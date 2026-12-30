import { distance, familiar, SUBJECTS } from "./language";
import {
  ASPECTS,
  type Aspect,
  type Explanation,
  type Intent,
  type Outside,
} from "./types";

/**
 * What an answer covers. The rules of `intents.ts` say which subject a
 * question names; that is not yet what it asks. «¿Quién pone los plazos?» is
 * no question for the list of dates. An intent only gets the question when its
 * answer covers the kind of question and knows every word left in it. A word
 * nobody expected is taken for one that changes what is asked.
 */

type Kind =
  | "if"
  | "who"
  | "when"
  | "where"
  | "why"
  | "amount"
  | "meaning"
  | "how"
  | "which"
  /** A permission or a duty: «¿puedo…?», «¿tengo que…?». */
  | "may";

/** «No sé si…», «dime si…»: a yes or no, not a condition. */
const WHETHER =
  /\b(se|sabes?|saber|dime|decirme|mira|mirar|ver|comprobar|comprueba|decide|decir) si\b/g;

const KINDS: Record<Kind, RegExp> = {
  if: /\bsi\b.|\bque (me |nos )?(pasa|pasaria|pasara|pasaba|ocurre|ocurriria|ocurrira|sucede|sucederia)\b(?! (con|en)\b)|\bque pasa .*\bcuando\b|\bconsecuencias?\b|\ben (el )?caso de\b/,
  who: /\b(quien|quienes)\b/,
  when: /\b(cuando|que dia|que mes|que fecha|cuanto (tiempo )?(tarda\w*|falta|queda|dura)|cuanto tiempo|cuantos? (dias|semanas|meses))\b/,
  where: /\b(donde|adonde)\b/,
  why: /\bpor que\b/,
  amount: /\b(cuanto|cuanta|cuantos|cuantas)\b/,
  meaning:
    /\bque (es|son|significan?|quieren? decir)\b(?! (lo|la|el) (que|primero|siguiente|proximo))|\b(en que consisten?|definicion|define)\b/,
  how: /\b(como|de que (forma|manera))\b/,
  which: /\b(que|cual|cuales)\b/,
  may: /\b(puedo|podria|podemos|pueden|se puede|se podria|me (deja|dejan|permite|permiten)|dejan|permiten|permitido|tengo que|tenemos que|hay que|debo|deberia|hace falta|obligatori\w+|obligad\w+|necesari\w+|necesito(?! (que|\w+[aei]r)\b))\b/,
};

/** What a question asks, to say that this is what is not known. */
export function aspectOf(text: string): Aspect | undefined {
  const kinds = kindsOf(text);
  return ASPECTS.find((aspect) => kinds.has(aspect));
}

function kindsOf(text: string): Set<Kind> {
  const plain = text
    .replace(WHETHER, "$1")
    .replace(/\bno se puede comprobar\b/g, "comprobar")
    // «Hasta qué día» asks when, not which of some days.
    .replace(
      /\b(que (dia|mes|fecha|momento|plazo)|cual es (la fecha|el plazo))\b/g,
      "cuando",
    );
  const found = new Set(
    (Object.keys(KINDS) as Kind[]).filter((kind) => KINDS[kind].test(plain)),
  );
  // «Por que», «tengo que» and «lo que» ask for no thing among others.
  if (
    found.has("meaning") ||
    found.has("if") ||
    !/\b(que|cual|cuales)\b/.test(
      plain.replace(
        /\b(por|hay|tengo|tiene|tienen|si|lo|la|el|los|las|para) que\b/g,
        "",
      ),
    )
  )
    found.delete("which");
  if (found.has("when")) found.delete("amount");
  return found;
}

const list = (text: string) => text.trim().split(/\s+/);

/** Little words and courtesy: they change nothing of what is asked. */
const COMMON = new Set(
  list(`a al el la los las lo le les un una unos unas de del y e o u ni en con
  para por que me te se nos os mi mis tu tus su sus nuestro nuestra yo tu el
  ella ellos es son era ser soy eres esta estan estoy estaba este esto estos
  estas ese esa eso esos esas hay he ha han has tengo tiene tienen tener teneis
  tienes tenemos haber hago hace hacen hacer hecho haceis voy va van vamos
  quiero quieres quisiera querria gustaria queria puedo puede pueden podria se
  saber sabes sabeis decir dime dice di decirme ensename muestrame dame ver veo
  mirar mira necesito debo deberia toca ya ahora hoy aun todavia no si cual
  cuales cuando cuanto cuantos cuanta cuantas como donde quien quienes algo
  alguna alguno algun algunas algunos ningun ninguna todo toda todos todas nada
  mas muy mucho mucha muchos muchas tan tambien solo pues entonces bueno oye
  hola buenas buenos tardes noches dias erasmo gracias favor porfa porfavor tio
  tia vale ok eh ser sera seria pero aqui asi sobre desde hasta entre i sin
  cosa cosas tal refiero ti mio quiere quieren significa significan pasa
  pasaria ocurre ocurriria sucede mia mios mias primero luego despues creo sea`),
);

type Scope = {
  kinds: readonly Kind[];
  /** «¿Qué puedo…?» asks which; «¿puedo…?» asks for leave. */
  may?: "always" | "among" | "when";
  /** Stems end in an asterisk. */
  words: readonly string[];
};

const scope = (
  kinds: readonly Kind[],
  words: string,
  may?: Scope["may"],
): Scope => ({ kinds, words: list(words), ...(may ? { may } : {}) });

const AGREEMENT = "learning agreement acuerdo estudios academico aprendizaje";
const COURSES = "asignatura* materia* ramo* seleccion";
const PLACES = "destino* universidad* ciudad* sitio*";

const SCOPES: Record<
  Exclude<Intent, "unknown" | "greeting" | "outside" | "explain">,
  Scope
> = {
  next: scope(
    ["which", "how", "where"],
    `entiendo siguiente proximo paso* empez* empiez* empec* continu* sigo sigue seguir
    tiro perdid* liad* lio agobiad* estancad* atascad* tarea* pendiente* avanzar
    adelantar falta* queda* ir irme irse salir erasmus intercambio movilidad
    fuera moment* orden`,
    "among",
  ),
  proposal: scope(
    ["which", "how", "amount"],
    `propuesta* borrador* ${AGREEMENT} version* falta* queda* termin* complet*
    acab* list* guardad* ${COURSES} pendiente* estado llevo hecha dentro unir cubrir`,
    "among",
  ),
  why: scope(
    ["why", "which", "meaning", "how"],
    `condicional* evaluad* evaluar candidat* recomend* recomiend* equivalen*
    encaj* sale salen aparec* analiz* motivo* razon debe significa* entiend*
    entender expli* diferencia* duda* revisar comprobar ${COURSES} color*
    pone amarill* verde* roj* gris* quiere* coincid* correspond* hallad*`,
    "among",
  ),
  fit: scope(
    ["which", "amount", "how", "why"],
    `encaj* cuadr* pega* casa casan equival* correspond* equipar* recomend*
    recomiend* alternativ* sustitu* reemplaz* parec* similar* coincid* cursar
    coger cojo estudiar dar elegir elijo tomar llevar vez lugar cambio sirve*
    servir* val* cubiert* fuera queda* calz* calc* empalm* emparej* ${COURSES}
    curso* opcion* ofrec* cita* candidat* destino* menos alli alla ahi lado
    fuente* prefiero interesa* convence`,
    "among",
  ),
  guides: scope(
    ["which", "amount", "where"],
    `guia* temario* silabo* syllabus programa* ficha* docente* falta* publicad*
    leid* ${COURSES} encontr* encuentr* tener destino`,
  ),
  credits: scope(
    ["which", "amount"],
    `credito* total* origen destino cubre* cubro llevo llevas lleva sum*
    elegid* seleccionad* escogid* puest* apuntad* recomend* condicional*
    evaluad* evaluar carga academica ${COURSES} val* cuenta* corresponden`,
  ),
  missing: scope(
    ["which", "amount"],
    `credito* falta* queda* llego llega alcanz* unir anadir cubrir ${COURSES}
    destino total*`,
  ),
  deadlines: scope(
    ["when", "which", "amount"],
    `plazo* fecha* limite* deadline calendario convocatoria* solicit* present*
    entreg* pedir pido cierra* cierre abre* apertura abiert* cerrad* acab* termin*
    venc* caduc* dia semana* mes queda* falta* ultim* proxim* pasa pasad* tarde
    tiempo nominaci* ${AGREEMENT} erasmus movilidad ${PLACES} enero febrero
    marzo abril mayo junio julio agosto septiembre octubre noviembre diciembre
    ir preguntarte pendiente* plaza* solicitud* inscri* apunt* intercambio`,
    "when",
  ),
  compare: scope(
    ["which", "amount", "how", "where"],
    `compar* diferencia* frente versus contra mejor* peor* convien* conven*
    interes* eleg* elij* gana ${PLACES} opcion* encaj* cubre* credito* recomiend*
    aconsej* sugier* dos ambos lado cara uno otro* resto excepto menos quitando
    descart* vez lugar ${COURSES}`,
  ),
  questions: scope(
    ["which", "how", "amount"],
    `pregunt* duda* coordina* tutor* prepar* lista llevar consult* coment* dig*
    decirle aclarar resolver pendiente* falta* queda* revisar reunion ${COURSES}`,
    "among",
  ),
  where: scope(
    ["where", "how"],
    `encuentr* encontr* busco consulto aparec* sale salen cambi* edit* guard*
    descarg* elij* elegir eleg* pongo llego voy entro entrar accedo llevame abre
    abreme abrir ir parte pagina* apartado seccion pantalla mapa favorit*
    finalista* compar* frente documento* pdf* archivo* propuesta* borrador*
    ${AGREEMENT} version* guia* cita* fuente* norma* reglamento catalogo plazo*
    calendario fecha* analisis analizar resultado* motor ${COURSES} plan
    semestre unir equivalencia* ajustes contrasena seguridad borrar eliminar
    cuenta verificacion perfil grado carrera periodo idioma* explorador
    buscador inicio portada principal principio ${PLACES}`,
  ),
  rules: scope(
    ["which", "amount"],
    `norma* reglament* regla* requisito* minim* maxim* menos cierto numero segun
    exig* oblig* pid* permit* deja* facultad escuela centro credito* aplic*
    reconoc* movilidad erasmus impid* cursar coger llevar curso semestre
    cuatrimestre ano exist* cumpl* ir irme ects ${COURSES} ${PLACES} nivel idioma*`,
    "always",
  ),
  analysis: scope(
    ["how", "when", "which", "amount"],
    `analisis analiz* motor resultado* estado salido termin* acab* list* complet*
    falta* queda* resum* ${PLACES} guardad* elegid* puest* llevo tal sigue siendo
    valid* pedid* pendiente* fall* anda repet* vigente otro*`,
  ),
  sources: scope(
    ["where", "how", "which"],
    `analisis mira comprueb* compara tiene origen procedencia informacion dato* fuente* sac* sale salen vien* cog*
    calcul* obt* gener* elabor* funcion* haces recomendaci* equivalencia* encaj*
    candidat* vuestr*`,
  ),
  decision: scope(
    ["who", "amount", "which"],
    `convalid* reconoc* aprob* aprueb* acept* decid* firma firman valid* garanti*
    oficial* vinculante definitiv* seguro fijo fiable* fiar* fio confi* palabra
    ultima visto luz verde dan dar dejan dejar cogen pasan ponen propuesta* learning
    agreement acuerdo
    credito* equivalencia* recomend* analisis ${COURSES} destino
    universidad coordina* resultado* erasmust plataforma practicas tfg tfm`,
  ),
  abilities: scope(
    ["which", "who", "how", "where", "meaning", "amount"],
    `puedes podes sabes capaz pregunt* respond* contest* entiend* entender
    resolver sos ia robot bot humano persona real inteligencia artificial
    alguien sirve* funcion* uso usar ayud* help socorro menu opciones comandos
    guarda* privad* privacidad dato* lee leen escribo plataforma web pagina app
    erasmust limit* cualquier tipo* consult* pedirte hacerte hacerme contarme
    vera veran ve ven propuesta* ofrec*`,
    "among",
  ),
  action: scope(
    ["how", "who", "where", "which"],
    `puedes podrias capaz haz guard* borr* elimin* quit* anad* agreg* met* envi*
    mand* cambi* analiz* analisis cre* descarg* gener* rellen* mont* elig* eleg*
    elij* escog* solicit* modific* repet* repit* repite lanz* pon* pid* baj*
    subir prepar* imprimir export* unir uno cuenta contrasena sesion pdf
    propuesta* borrador* version* equivalencia* destino* universidad ciudad
    favorit* lista ${COURSES} perfil grado carrera periodo semestre cuatrimestre
    curso primer segundo coordina* tutor* otro* saved document* interes*`,
  ),
};

/** «¿Puedo descargar…?»: things of the platform, which anybody can do. */
const OURS =
  /\b(guard\w+|descarg\w+|pdf|repet\w+|analiz\w+|borr\w+|propuestas?|perfil|lista)\b|\bcambiar (de |las |mis )*(asignaturas|materias)( despues| luego| mas tarde)?$/;

const EXPLAINED: Record<Explanation, Scope> = {
  credits: scope(
    ["meaning", "amount", "which"],
    "credito* europeo* hora* vale valen trabajo",
  ),
  yearCredits: scope(
    ["amount", "which"],
    "credito* curso ano academico completo entero cada",
  ),
  agreement: scope(["meaning"], `${AGREEMENT} documento`),
  agreementSigns: scope(
    ["who", "when", "which", "amount"],
    `${AGREEMENT} firm* aprueb* aprob* valid* autoriz* visto antes ir irme irse
    salir documento parte* persona*`,
    "always",
  ),
  agreementChanges: scope(
    ["who", "when", "amount", "if"],
    `${AGREEMENT} cambi* modific* ${COURSES} vez alli alla ahi lleg* durante
    estancia estando estar fuera destino empez* empiec* mitad tiempo curso
    semestre plazo* fecha* limite tope dia semana* ir irme`,
    "always",
  ),
  uncovered: scope(["meaning"], "sin candidat*"),
  cancelled: scope(
    ["if", "which", "how"],
    `cancel* anul* quit* retir* elimin* cae caen cayera desaparec* ofrec* impart*
    dan abre* ${COURSES} destino curso universidad alli`,
  ),
  guideChanged: scope(
    ["if", "which"],
    `cambi* actualiz* modific* guia* temario* ${COURSES} destino universidad
    analisis`,
  ),
  analysisTime: scope(["when"], "tard* analisis analiz* dura* tiempo destino"),
  privacy: scope(
    ["which", "how", "where", "meaning", "amount"],
    `privacidad privad* dato* personal* guard* almacen* conserv* informacion
    perfil proteg* politica borr*`,
  ),
  privacyWho: scope(
    ["who"],
    `dato* personal* ve ven ver vera veran lee leen acced* acceso propuesta*
    perfil informacion mirar analisis universidad* coordina* tutor* profesor*
    estudiante* companer* otro* otra* gente persona* alguien borrador*`,
    "always",
  ),
  destinations: scope(
    ["which", "amount"],
    `${PLACES} pais* ir disponible* existen erasmus`,
    "among",
  ),
};

/** Words that any subject without data may come with. */
const AROUND = `pedir pido pid* solicit* consegu* consig* necesit* cuando plazo*
  fecha* acaba* termin* empiez* empez* conceden concedid* recib* perd* pierd*
  renunci* quit* ped* exig* busc* encontr* encuentr* alli alla ahi destino
  universidad* ciudad* erasmus movilidad intercambio estancia curso semestre
  cuatrimestre mes meses ano semana* antes ir irme voy extranjero fuera
  estudiant* minim* maxim* falta* tarda* datos norma* requisito* decid*
  aprueb* aprob* da dan den italia francia alemania portugal polonia chequia
  austria belgica holanda paises bajos suecia noruega dinamarca finlandia
  islandia irlanda grecia hungria rumania bulgaria croacia eslovenia eslovaquia
  estonia letonia lituania malta chipre luxemburgo turquia serbia suiza reino
  unido inglaterra europa espana`;

/**
 * What is out of reach, with the words of each subject. «Plaza» beside
 * «garaje» or «nota» beside «voz» is something else, and nobody says so.
 */
const OUT = Object.fromEntries(
  Object.entries({
    money: `beca* dinero ayuda* economica* financi* cuesta* costar caro cara
      barat* precio* presupuesto euros pag* matricula gast* coste* cobr*
      ingres* devol* devuelv* cant* mensual* ${COURSES}`,
    housing: `piso* alojamiento* aloj* residencia* alquil* habitacion* viv*
      compart* duermo dormir casa contrato* fianza firm* reserv*`,
    papers: `visado* visa pasaporte dni nie seguro* medic* tarjeta sanitari*
      sanidad vacuna* permiso residencia certificado estancia vuelo* billete*
      avion tren viaj* viaje salud accidente* europe* ue caduc* renov* sac*
      cubr* barat* pag* vale valen sirv*`,
    language: `b1 b2 c1 c2 toefl ielts cambridge certificado* idioma* nivel
      ingles italiano frances aleman portugues polaco examen* traduc* valid*
      vale valen sirv* titulo* acredit* demostr* oficial*`,
    grades: `nota* media necesari* acceso calificacion* expediente suspend*
      suspens* aprob* aprueb* pas* convier* convert* cuenta* guard* pon*
      ${COURSES} ects credito*`,
    guideUpload: `subir subo adjunt* cargar enviaros enviar pasaros aportar
      guia* pdf temario* archivo* documento* ${COURSES}`,
    teaching: `examen* horario* profesor* profe* dificil* facil* dificultad
      clase* presencial* online ingles italiano frances aleman portugues polaco
      checo idioma* docencia primer segundo dan da imparte* ${COURSES} cursar
      coger estudiar mejor mas aprobar reglamento*`,
    places: `plaza* sitio nota* corte admit* admision cogeran quedan libre*
      ofert* hay cuantas ofrec* dado concedid* dan`,
    message: `escrib* contact* habl* llam* correo* email mail telefono
      whatsapp mensaje* coordina* tutor* oficina alguien persona profesor*
      secretaria humano companer* internacional* duda* tienes ten*`,
    life: `fiesta* clima frio calor llueve tiempo comida* restaurante*
      turismo visit* viaj* lig* discoteca* marcha ambiente seguridad ciudadana
      transporte* mejor* bonit* bar* sal*`,
    other: `chiste* cuentame poema* cancion* escribe* amor futbol receta*
      deberes ejercicio* resuelve capital presidente trabajo fin tfg tfm
      practicas empresa* programa* codigo horoscopo bitcoin pelicula* serie*
      fuera convalid* grado master`,
  }).map(([topic, words]) => [topic, list(`${AROUND} ${words}`)]),
) as unknown as Record<Outside, readonly string[]>;

/** Whether everything in a question is about these subjects. */
export const isOnly = (topics: readonly Outside[], text: string): boolean =>
  // «Eso queda fuera de lo que sé hacer» says nothing of any subject.
  (topics.length === 1 && topics[0] === "other") ||
  leftOver(
    topics.flatMap((topic) => OUT[topic]),
    text,
  ).length === 0;

const knows = (words: readonly string[], word: string) =>
  words.some((known) =>
    known.endsWith("*") ? word.startsWith(known.slice(0, -1)) : word === known,
  );

/** Their answers say that a name in the question is none of the student's. */
const SAYS_NAMES: ReadonlySet<unknown> = new Set(["fit", "why", "compare"]);

/** The same words about something the answer does not say. */
const NOT_IT: Partial<Record<Intent, RegExp>> = {
  // The proposal is not that document: only what is left to decide is shared.
  proposal:
    /^(?!.*\b(falta|queda|termin|acab|complet)).*\b(learning|agreement|acuerdo)\b/,
  decision:
    /^(?!.*\b(aprob|aprueb|acept|convalid|reconoc)).*\b(learning|agreement|acuerdo)\b/,
  // «¿Cómo llego a Brno?» is a journey, and that document is not here.
  where: /\bllego( a| al| a la)?$|^donde esta$|\b(learning|agreement)\b/,
  // «Con 24 créditos me vale» asks whether they are enough.
  credits: /\d|\b(quiero|me vale)\b/,
  // To change something has its own dates, which are not those of a call.
  deadlines:
    /\bcalendario (academico|escolar)\b|\b(cambi(ar\w*|os?|en?)|modific\w+)\b/,
  questions:
    /^(?!.*\b(pregunt|duda|consult|aclar|decir|di[gc]|coment|prepar|llev|revis)).*\b(coordina|tutor)/,
};

/** «Tngo» is «tengo»; a word that means something is never brought closer. */
const typed = (words: readonly string[], word: string) =>
  word.length > 3 &&
  !familiar(word) &&
  [...COMMON, ...words].some(
    (known) => known.length > 3 && distance(word, known, 1) <= 1,
  );

/** The words of a question that these do not account for. */
const leftOver = (words: readonly string[], text: string) =>
  text
    .split(" ")
    .filter(
      (word) =>
        word !== "" &&
        !/^\d+$/.test(word) &&
        !COMMON.has(word) &&
        !knows(words, word) &&
        !typed(words, word),
    );

type Named = { course?: boolean; named?: boolean };
export type Covered = Intent | { explain: Explanation };

/** «¿Qué puedo…?» asks which, not for leave. */
const among = (kinds: ReadonlySet<Kind>) =>
  (["which", "how", "amount", "where", "who"] as const).some((k) =>
    kinds.has(k),
  );

/** What an answer does not know of a question; null when it is another one. */
function unknownTo(
  about: Covered,
  text: string,
  { course = false, named = false }: Named,
): string[] | null {
  if (about === "greeting" || about === "unknown") return [];
  const found =
    typeof about === "object"
      ? EXPLAINED[about.explain]
      : about === "explain" || about === "outside"
        ? null
        : SCOPES[about];
  if (!found) return null;
  if (typeof about === "string" && NOT_IT[about]?.test(text)) return null;
  const { words, may } = found;
  const kinds = kindsOf(text);
  const allowed = [...kinds].every((kind) => {
    if (kind !== "may") return found.kinds.includes(kind);
    if (may === "always") return true;
    if (may === "when") return kinds.has("when") || kinds.has("which");
    if (about === "action") return OURS.test(text);
    // «¿Se puede convalidar…?»: whoever asks it, only the university says.
    if (about === "decision")
      return /\b(convalid|reconoc)/.test(text) || among(kinds);
    // «¿Puedo cursar Redes en Bolonia?» has what the analysis says of it.
    if (about === "fit" && course) return true;
    return may === "among" && among(kinds);
  });
  if (!allowed) return null;
  return leftOver(words, text).filter(
    (word) =>
      !(
        named &&
        SAYS_NAMES.has(about) &&
        (!familiar(word) || SUBJECTS.has(word))
      ),
  );
}

/**
 * Whether the answer of an intent covers the question. `named`: it carries a
 * name that is nobody's, which the answer itself says it does not know.
 */
export const covers = (about: Covered, text: string, clues: Named = {}) =>
  unknownTo(about, text, clues)?.length === 0;

const RECOGNISE = /\b(convalid|reconoc|reconoz)\w+/;
const DECIDE =
  /\b(decid\w+|decision|aprueb\w+|aprob\w+|valid\w+|acept\w+|autoriz\w+|depende\w*|manda|ultima palabra|visto bueno|luz verde)\b/;
const WHO_DECIDES =
  /\b(quien|quienes|vosotros|vosotras|vuestra|ustedes|erasmust|erasmo|plataforma|universidad|coordina\w+)\b/;
const WHO_WORDS = list(`${SCOPES.decision.words.join(" ")}
  reconoz* decision autoriz* depende* manda vosotros vosotras vuestr* ustedes
  da alli alla fuera erasmo web app equipo oficina internacional secretaria facultad departamento
  tutor* profesor* origen casa volver vuelv* vuelta curs* estudi* hech* hag*
  cog* llev* seguridad garantia posib* probab* final siempre fijo parte sino
  universidades caso`);

/**
 * Who decides, or whether something will be recognised, asked in any way. It
 * is the first rule of the product and always has the same answer, so that it
 * is looked at before the rest. When, why or how it is done is another thing.
 */
export function asksToDecide(text: string): boolean {
  const asked = text
    .replace(/\bcomo (se|sabre|(puedo |podria )?saber) si\b/g, "si")
    // «Depende de vosotros que me las reconozcan» asks for no thing.
    .replace(/(?<=\w )que (?=(me|nos|se|no|l[oa]s?)\b)/g, "");
  if (
    !RECOGNISE.test(asked) &&
    !(DECIDE.test(asked) && WHO_DECIDES.test(asked))
  )
    return false;
  const kinds = kindsOf(asked.replace(/^(y |e )?si /, ""));
  const who = kinds.has("who");
  return (
    [...kinds].every(
      (kind) => kind === "who" || kind === "may" || (who && kind === "which"),
    ) && leftOver(WHO_WORDS, asked).length === 0
  );
}

/** Answers that say something of the student, or of a word, and no more. */
const OFFERED: ReadonlySet<Covered> = new Set([
  "proposal",
  "fit",
  "guides",
  "missing",
  "deadlines",
  "rules",
  "analysis",
  "questions",
  "sources",
  "next",
]);

/**
 * Whether an answer is close enough to be offered as «quizá buscas esto»: it
 * is for that kind of question and only one everyday word is new to it. A
 * word after «de» or «para» says of what or what for: that is another thing.
 */
export function isClose(about: Covered, text: string, clues: Named): boolean {
  if (typeof about === "string" && !OFFERED.has(about)) return false;
  const [word, ...more] = unknownTo(about, text, clues) ?? [];
  // Some word of the question has to be about this, not only its verb.
  const said = text
    .split(" ")
    .filter((w) => !COMMON.has(w) && !/^\d+$/.test(w));
  if (said.length < 2) return false;
  return (
    word !== undefined &&
    more.length === 0 &&
    familiar(word) &&
    !SUBJECTS.has(word) &&
    !new RegExp(
      `\\b(de|del|para|por|con|sin|en|al?)( (el|la|los|las|un|una|mi|su))? ${word}\\b`,
    ).test(text)
  );
}
