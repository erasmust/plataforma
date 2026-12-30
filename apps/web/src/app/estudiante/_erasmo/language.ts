import { normalizeText } from "../shell/commands";

/**
 * Spanish as students write it: without accents, abbreviated and with typos.
 * It returns plain words, ready to be compared with the rules of `intents.ts`.
 */

const SHORT: Record<string, string> = {
  q: "que",
  k: "que",
  ke: "que",
  qe: "que",
  xq: "por que",
  pq: "por que",
  porq: "por que",
  porque: "por que",
  xk: "por que",
  x: "por",
  d: "de",
  dnd: "donde",
  dond: "donde",
  cnd: "cuando",
  cndo: "cuando",
  tb: "tambien",
  tmb: "tambien",
  tbn: "tambien",
  toy: "estoy",
  pa: "para",
  uni: "universidad",
  asig: "asignatura",
  asigs: "asignaturas",
  asigna: "asignatura",
  asignas: "asignaturas",
  coordi: "coordinacion",
  ects: "creditos",
  creds: "creditos",
  deadlines: "plazos",
  cred: "creditos",
  info: "informacion",
  vs: "frente a",
};

/** Words the rules look for: a typo is brought back to one of these. */
const VOCABULARY = `
abrir acepta aceptada aceptan aceptar aceptaran acuerdo adjuntar agreement
alojamiento alternativa alternativas analisis analiza analizado analizados
analizando analizar anadir apartado aprobada aprobado aprobar aprueba asignatura
asignaturas ayuda ayudar ayudarme beca becas borrador borradores buscar
calendario cambiar catalogo coincide comparar comparacion compara compararlos
condicional condicionales comprobar convalida convalidan convalidar convalidacion
convalidado convalidada convalidaron convocatoria coordinacion coordinador coordinadora corresponde correspondencia
creditos cuadra cuando cuanto cuantos cursar decide decidir descargar
destino destinos diferencia diferencias documento documentos donde duda dudas
elegir elegido eliminar empezar empiezo encaja encajan encajar encajaria
encontrar encuentro enviar equivale equivalencia equivalencias equivalente
estudios evaluada evaluadas evaluado evaluar explica explicame explicar falta
faltan fecha fechas finalistas guarda guardado guardados guardar guia guias
hacer incompleta informacion learning limite mapa mejor motivo necesito norma
normas normativa pendiente pendientes perfil plazo plazos pregunta preguntar
preguntas prepara preparar programa propuesta propuestas puedes puedo
reconoce reconocen reconocer reconocida reconocido reconocieron reconocimiento recomendada recomendadas
recomienda reglamento regla reglas requisito requisitos residencia seguro
semestre siguiente solicitud subir temario terminar universidad version
versiones visado
`
  .trim()
  .split(/\s+/);
const KNOWN = new Set(VOCABULARY);

/** Common words one letter away from the vocabulary that are not typos. */
const LEAVE = new Set(
  `descarga descargo descargas guardas guardais borro borra elimina elimino
  anade anado cambia cambian cambien cambiaron compro cuanta cuantas cuentas cuenta puede pueden podes hacen hacia dando donde
  mejora mejores mejorar falto falte faltas fechado guiar guiado plaza plazas
  planes seguir segura seguros semestral normal normales reglar deciden decidido
  decidio aprobo destinado preguntado cuantos comparado compare documental
  programar programas programacion cambios cambio buscando busca encuentra
  encuentran acepto acepte pierdo quiero quiere entiendo entiende siguientes
  version pendientes convocar limites tiene tienen tengo todavia ahora entrega
  entregar envio envia enviado manda mandar elijo elige escojo escoger existe
  exactamente alguna algunas ninguna estudio estudiar estudiante estudiantes
  analizo analice evaluo evaluacion guardo guarde preparo prepare empieza empiece
  recomendacion recomendado cursos curso cursa subo sube creador explicas explico
  regalo reglado necesita visitado visita condiciones condicion dudar duro
  preguntarte preguntarle preguntaros
  descartan descarta descarte compilacion guardia haber
  solicitar solicitado solicitada solicitan solicitarlo comprar compra comprado
  comprada compartir menor plano planos cuento cuentos curar falsa falso
  terminado terminada terminados terminadas acabada
  terminal residente residentes compran conductor condimento preparado
  fecho fechan motivos motiva marcar marca cuadro cuadros`
    .trim()
    .split(/\s+/),
);

/**
 * Everyday words of a question. One that is not here, where a name would be,
 * is taken for a course or a city that Erasmo does not know.
 */
const EVERYDAY = new Set(
  `ahora hoy manana ayer antes despues luego pronto tarde siempre nunca jamas
  todo toda todos todas nada algo alguien nadie alguno algunos varias varios
  mucho mucha muchos muchas poco poca pocos pocas menos bastante demasiado
  cada otro otra otros otras mismo misma mismos mismas propio propia solo sola
  tambien tampoco ademas aunque pero sino como para entre sobre hasta desde
  hacia segun durante mediante contra sin con este esta esto estos estas ese
  esa eso esos esas aquel aquella aquello aqui alli alla ahi cerca lejos dentro
  fuera arriba abajo encima debajo delante detras medio mitad doble resto parte
  partes total cosa cosas forma manera modo caso casos vez veces momento rato
  dias semana semanas meses anos ano enero febrero marzo abril mayo
  junio julio agosto septiembre octubre noviembre diciembre lunes martes
  miercoles jueves viernes sabado domingo invierno primavera verano otono
  primero primera primeros segundo segunda tercero tercera cuarto cuarta ultimo
  ultima ultimos ultimas proximo proxima proximos proximas anual cuatrimestre
  cuatrimestres trimestre curso cursos clase clases examen examenes horario
  horarios nota notas media minima minimo maxima maximo numero cantidad suma
  materia materias ramo ramos lista listas opcion opciones oferta ofertas
  plaza plazas ciudad ciudades pais paises sitio sitios lugar lugares europa
  espana erasmus erasmo movilidad intercambio estancia viaje facultad escuela
  centro campus oficina secretaria profesor profesora profesores profe tutor
  tutora tutoria companero companeros amigo amiga amigos gente persona personas
  estudiante estudiantes alumno alumna alumnos grado grados carrera carreras
  titulacion plan planes tema temas nivel ingles italiano frances aleman
  portugues polaco checo espanol idioma idiomas examen favor gracias hola
  verdad serio acuerdo ejemplo culpa motivo causa razon error problema problemas
  ayuda respuesta respuestas estado estados situacion proceso tramite tramites
  papeles papel hoja texto pagina paginas pantalla boton menu enlace correo
  email mail telefono mensaje cuenta contrasena sesion datos dato cita citas
  fuente fuentes convocatoria convocatorias publicado publicada publicados
  oficial tiempo dinero euros precio casa piso alquiler vivir comida fiesta
  clima mapa inicio portada busqueda buscador chat robot 
  humano maquina recomendada recomendadas recomendado recomendados
  recomendacion recomendaciones condicional sirve sirven sale salen salga
  salido salieron cubre cubren cubrir cubra tiene tienen tengo tenia tendria
  tener tenemos teneis estoy estas estamos estan estaba estara este seria sera
  seran sido siendo siguen sigue sigo hago hace haces haceis hacen hecho hizo
  haria hare dice dicen dijo dime digo decir digas dame dale damos dando quiero
  quieres quiere quieren queria querria quisiera prefiero preferia gusta gustan
  gustaria puedo puede pueden podria podrian podemos debo debe deben deberia
  tocaria toca tocan vale valen valdria parece parecen parecida parecidas
  parecido parecidos similar similares igual iguales distinto distinta distintos
  distintas diferente diferentes mejor mejores peor peores bueno buena buenos
  malo mala facil dificil rapido claro clara listo lista listos nuevo nueva
  nuevos viejo vieja actual actuales anterior anteriores posible posibles
  imposible probable disponible disponibles pendiente completo completa
  completos abierto abierta abiertos cerrado cerrada cerrados falta faltan
  sobra sobran queda quedan quedo quede llevo llevar llevas paso pasos pasa
  pasan pasar paso pasado pasada saber conocer entender elegido elegida elegidas
  elegidos cogido cogida puesto puesta guardada guardadas ir irme irse vamos
  voy vais fui viajar volver vuelta venir vengo cuatro cinco seis siete ocho
  nueve diez doble juntas juntos junto cambio cambios menos excepto salvo
  descartar descarto descartado preferiria interesa interesan conviene convienen
  mostrar muestra muestrame ensename ensena verlo verla verlos verlas usar
  usarlo resumen resumir detalle detalles general concreto especial importante
  fiable confiar confianza fijo cuadran casan pega pegan emparejo
  ningun ninguno quien quienes cuyo cuya cual cuales porque acaso quiza quizas
  bien fatal regular ojala vaya venga oye mira perdon perdona disculpa sobre
  tareas tarea agenda aviso avisos carta certificado certificados beca seguro
  viendo haciendo mirando pensando buscando intentando vista larga largo corto
  corta grande pequeno alta alto baja bajo carga practicas 
  temario temarios silabo syllabus asignaturas optativa optativas obligatoria
  obligatorias troncal basica basicas troncales tipo tipos distintivo
  seleccion conjunto mucha vecina gato azul chiste hazme hacerme ponme dejan deja dejar llegar
  llego llega llegan entra entran entrar pide piden pedir exige exigen dentro
  universidades destinos version versiones candidata candidatas candidato
  evaluar evaluado evaluada evaluadas sacar saca saco saque sumar suman sumo
  valida valido validas aceptar firma firmar firmado decidido marcada marcado
  estudio estudias estudiar tratar trata tratan contar cuenta cuentame habla
  hablar hablo relleno rellenar repetir repito ordenar orden prioridad
  prioritaria importa importan bachillerato master doctorado
  ambos ambas dos tres uno una unos unas cualquiera cualquier
  cubierta cubiertas cubierto cubiertos porfa porfavor plis porfi tio tia xfa totales finales amarillo amarilla verde
  rojo roja gris naranja color colores eres sois somos soy vuestra vuestro
  vuestras vuestros nuestra nuestro tuya tuyo suya suyo mia mio mias mios urgente
  enseguida basta parado parada raro rara entonces igualmente realmente
  solamente relacionado relacionada relacionadas apuntado apuntada valdra
  serviria servira aprovechar aprovecho necesaria necesario necesarios
  necesarias fallo falla fallado fallan funciona funcionan roto rota`
    .trim()
    .split(/\s+/),
);

/**
 * Everyday words that also say which subject it is: «Ingeniería de datos» is
 * not «Ingeniería del Software», however common «datos» is.
 */
export const SUBJECTS = new Set(
  `datos dato informacion requisito requisitos web webs europa espana america
  movil moviles gestion calidad seguridad proyecto proyectos documentacion
  documentos general generales basica basicas basico basicos aplicada aplicadas
  aplicado social sociales internacional internacionales empresa empresas
  negocio negocios trabajo persona personas tiempo texto textos mensajes
  idiomas ingles frances aleman italiano espanol problemas numero numeros
  dinero precios clima mapas practicas maquina maquinas humano humana humanos
  humanas cuentas costes robot robots digital digitales real reales moderna
  moderno actual nueva nuevas programa programas salud vida arte artes ciencia
  ciencias abierto abierta abiertos abiertas cerrado cerrada cerrados cerradas
  especial especiales`
    .trim()
    .split(/\s+/),
);

/** Letters lost, added or swapped inside a long word, never one for another. */
export function slip(typed: string, word: string): boolean {
  if (typed.length < 6 || word.length < 6) return false;
  if (typed.slice(0, 3) !== word.slice(0, 3)) return false;
  if (distance(typed, word, 1) > 1) return false;
  const sorted = (w: string) => [...w].sort().join("");
  return typed.length !== word.length || sorted(typed) === sorted(word);
}

/** Verbs with or without a pronoun: «comparar», «decirme». */
const VERB = /^[a-z]{2,}(ar|er|ir|ando|iendo)(me|te|se|lo|la|los|las|le|les)*$/;

export const familiar = (word: string): boolean =>
  word.length < 4 ||
  // «Programación» is no typo of «programa», but it is a subject.
  (word !== "programacion" && isEveryday(word));

const LITTLE = new Set(
  `a al ahi ano aun ay con da dan de del dia di doy e el en era eran es ese esa
  eso fue ha han has hay he hoy i ir la las le les lo los mal mas me mi mia mio
  mis muy ni no nos o os par por que se ser si sin son su sus tal tan te ti tu
  tus u un una uno va van ve ven ver vez voy y ya yo q k x d ok hey dos`
    .trim()
    .split(/\s+/),
);

/**
 * Right after a title nothing is taken for granted: «Biología molecular» ends
 * like a verb, and «Redes WAN» is not a little word.
 */
export const plainAfterTitle = (word: string): boolean =>
  word.length < 4
    ? LITTLE.has(word) || Object.hasOwn(SHORT, word)
    : EVERYDAY.has(word) ||
      Object.hasOwn(SHORT, word) ||
      LEAVE.has(word) ||
      KNOWN.has(word) ||
      VOCABULARY.some((known) => slip(word, known));

const isEveryday = (word: string): boolean =>
  saidAs(word) !== undefined ||
  EVERYDAY.has(word) ||
  Object.hasOwn(SHORT, word) ||
  LEAVE.has(word) ||
  KNOWN.has(word) ||
  VOCABULARY.some((known) => slip(word, known)) ||
  VERB.test(word);

/** Edits between two words, a swap of neighbours counting as one. */
export function distance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let before: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      const same = a[i - 1] === b[j - 1];
      let cost = Math.min(
        (last[j] ?? 0) + 1,
        (row[j - 1] ?? 0) + 1,
        (last[j - 1] ?? 0) + (same ? 0 : 1),
      );
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1])
        cost = Math.min(cost, (before[j - 2] ?? 0) + 1);
      row.push(cost);
    }
    if (Math.min(...row) > limit) return limit + 1;
    before = last;
    last = row;
  }
  return last[b.length] ?? limit + 1;
}

/** How many edits still make a typo: short words are never corrected. */
export const typoLimit = (word: string) =>
  word.length >= 9 ? 2 : word.length >= 5 ? 1 : 0;

/**
 * A word as it sounds: «canviar» and «cambiar», or «kien» and «quien», are
 * spelled apart and said alike.
 */
const sound = (word: string): string =>
  word
    .replace(/v/g, "b")
    .replace(/n(?=[bp])/g, "m")
    .replace(/qu(?=[ei])|k/g, "K")
    .replace(/ch/g, "X")
    .replace(/c(?=[ei])|z/g, "s")
    .replace(/c/g, "K")
    .replace(/h/g, "")
    .replace(/g(?=[ei])/g, "j")
    .replace(/ll/g, "y");

let bySound: ReadonlyMap<string, string | null> | null = null;

/** The word that sounds like this one, when there is only one. */
function saidAs(word: string): string | undefined {
  if (!bySound) {
    const found = new Map<string, string | null>();
    for (const known of new Set([...VOCABULARY, ...EVERYDAY]))
      if (known.length > 4)
        found.set(sound(known), found.has(sound(known)) ? null : known);
    bySound = found;
  }
  return (word.length > 3 && bySound.get(sound(word))) || undefined;
}

/**
 * Brings a typo back to a word of the rules. Its beginning has to be right,
 * unless two neighbours are swapped: «desconocido» is not «reconocido», nor
 * «formas» «normas». Two letters only count in a long word.
 */
export function corrected(word: string): string {
  // «Respuesta» is a word of its own, not a typo of «propuesta».
  if (KNOWN.has(word) || LEAVE.has(word) || EVERYDAY.has(word)) return word;
  const said = saidAs(word);
  if (said) return said;
  if (word.length < 5) return word;
  const sorted = (w: string) => [...w].sort().join("");
  const twice = (known: string) =>
    word.length >= 9 &&
    known.length >= 9 &&
    known.slice(0, 4) === word.slice(0, 4);
  let best = word;
  let least = 3;
  for (const known of VOCABULARY) {
    if (known.length < 5) continue;
    const edits = distance(word, known, 2);
    if (edits >= least) continue;
    const alike =
      edits === 1
        ? known.slice(0, 2) === word.slice(0, 2) ||
          sorted(known) === sorted(word)
        : twice(known);
    if (alike) {
      best = known;
      least = edits;
    }
  }
  return best;
}

/** Words of a text, without accents, signs or repeated letters («holaaa»). */
export function words(text: string): string[] {
  return (
    normalizeText(text)
      // «Redes III» has no letter repeated by hand.
      .replace(/\b(?!iii\b)[a-z]+/g, (word) =>
        word.replace(/([a-z])\1{2,}/g, "$1"),
      )
      .replace(/([a-z]{2}[aeiou])[aeiou]\b/g, (all, kept: string) =>
        all.at(-1) === kept.at(-1) ? kept : all,
      )
      .replace(/[^a-z0-9ñ]+/g, " ")
      .trim()
      .split(" ")
      .filter(Boolean)
  );
}

/** The question in plain words, with abbreviations and typos undone. */
export function plain(tokens: readonly string[]): string {
  return (
    tokens
      .map((word) =>
        Object.hasOwn(SHORT, word) ? (SHORT[word] ?? word) : corrected(word),
      )
      // «Créditos ECTS» says the same thing twice.
      .filter((word, i, all) => word !== "creditos" || all[i - 1] !== word)
      .join(" ")
  );
}

/** Words of a question in English, enough to tell it from a Spanish one. */
const ENGLISH =
  /\b(how|what|when|where|who|why|which|is|are|do|does|can|should|my|the|am|i|if|gets?)\b/gi;

/** Longest first: «how many» before «how». */
const FROM_ENGLISH: readonly (readonly [RegExp, string])[] = [
  [/\bhow many\b/gi, "cuántos"],
  [/\bhow long (does|will)?\b/gi, "cuánto tarda"],
  [/\b(how (do|can|should) i|how to)\b/gi, "cómo"],
  [/\bwhat (should|do|can) i do\b/gi, "qué hago"],
  [/\bwhat (happens )?if\b/gi, "qué pasa si"],
  [/\bwhat('s| is| are| does)\b/gi, "qué es"],
  [/\b(when is|when are|when)\b/gi, "cuándo"],
  [/\b(where is|where are|where)\b/gi, "dónde está"],
  [/\bam i missing\b|\bdo i (still )?need\b/gi, "me faltan"],
  [/\bcredits?\b/gi, "créditos"],
  [/\b(courses?|subjects?)\b/gi, "asignatura"],
  [/\b(cancell?ed|removed)\b/gi, "cancelada"],
  [/\banalys[ei]s\b/gi, "análisis"],
  [/\b(ready|finished|done)\b/gi, "terminado"],
  [/\bdownload\b/gi, "descargar"],
  [/\bdeadlines?\b/gi, "plazo"],
  [/\bwho\b/gi, "quién"],
  [/\bsigns?\b/gi, "firma"],
  [/\bto apply\b/gi, "para solicitar"],
  [/\bapply\b/gi, "solicitar"],
  [/\bchange\b/gi, "cambiar"],
  [/\bnext\b/gi, "ahora"],
  [/\bproposal\b/gi, "propuesta"],
  [/\bdestinations?\b/gi, "destinos"],
  [/\bmy\b/gi, "mi"],
  // An accent also ends a word here: this is not the start of «análisis».
  [/\ban?\b(?![à-ÿ])/gi, "un"],
  [/\bis\b/gi, "está"],
  [/\bgets?\b/gi, "está"],
  [/\bthe\b/gi, "el"],
];

/**
 * The few words of a question in English that the rules know in Spanish. A
 * sentence that names a course by its title stays as it is written.
 */
export function fromEnglish(text: string, titles: readonly string[]): string {
  const found = new Set(text.toLowerCase().match(ENGLISH) ?? []);
  if (found.size < 2) return text;
  const flat = normalizeText(text);
  if (titles.some((t) => t && flat.includes(normalizeText(t)))) return text;
  return FROM_ENGLISH.reduce((said, [en, es]) => said.replace(en, es), text);
}
