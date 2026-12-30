import {
  asksToDecide,
  aspectOf,
  type Covered,
  covers,
  isClose,
  isOnly,
} from "./scope";
import type {
  Ask,
  Aspect,
  Explanation,
  Intent,
  Outside,
  Place,
  Task,
} from "./types";

/**
 * What a question is about, by rules. Each rule reads the question in plain
 * words (`language.ts`) and without the names of courses and destinations. The
 * intent with most weight wins; below `ENOUGH` nobody does. They only find the
 * subject: `scope.ts` says whether its answer covers what is asked of it. A
 * rule that is wrong is worse than one that is missing.
 */

export type Clues = {
  course: boolean;
  /** How many of the student's destinations it names. */
  destinations: number;
  /** It carries a name that is nobody's: the answer says it on its own. */
  named?: boolean;
};

type Rule = [pattern: RegExp, weight: number];

const ENOUGH = 2;

const RULES: Record<
  Exclude<Intent, "unknown" | "greeting" | "outside" | "where" | "explain">,
  readonly Rule[]
> = {
  next: [
    [/^no entiendo( nada)?$/, 8],
    [
      /\bque (me )?(necesito|hace falta|hay que hacer)( hacer| saber)? para (ir|irme|irse|salir|hacer)( un| el)?( de| al| fuera)?( erasmus| intercambio| movilidad)?$/,
      6,
    ],
    [/\b(siguiente|proximo) paso\b/, 5],
    [/\b(por|x) donde (empiez|empez|sig|tiro|voy)/, 5],
    [/\bno se (ni )?(por donde|que hacer|como empezar|que toca)/, 5],
    [
      /\bque (tengo|debo|debería|deberia|hay|habria|me toca|toca|hago|puedo)( que)?( hacer)?( yo)?( ahora| hoy| ya| primero| despues| luego)?$/,
      4,
    ],
    [/\bque (hago|toca|me toca|tengo que hacer|debo hacer|deberia hacer)\b/, 3],
    [/\b(y )?ahora que\b/, 3],
    [/\b(perdid[oa]|liad[oa]|agobiad[oa]|estancad[oa]|atascad[oa])\b/, 3],
    [/\b(empezar|empiezo|continuar|continuo|sigo|seguir)\b/, 2],
    [/\bque (es lo )?(primero|siguiente|proximo)\b/, 4],
    [/\b(tareas?|cosas) (tengo |me quedan? )?pendientes?\b/, 4],
    [/\b(tengo|(me )?(queda|falta)) algo( por hacer| pendiente)?\b/, 4],
    [/\bpasos?\b/, 1],
    [/\bcomo voy\b/, 3],
    [/^(y )?que sigue$/, 4],
    [/\b(avanzar|adelantar)\b/, 3],
    [/\bque (me )?(falta|queda)n?( por)? hacer\b/, 4],
    [/\bcomo (va|esta) todo\b/, 4],
  ],
  proposal: [
    [/\bpropuestas?\b/, 2],
    [/\b(learning|agreement|acuerdo de estudios|acuerdo academico)\b/, 2],
    [/\bborrador(es)?\b/, 2],
    [
      /\b(falta|faltan|queda|quedan|pendientes?|incomplet[oa]s?|terminar|completar|acabar|lista|listo|al dia|estado)\b/,
      1.5,
    ],
    [
      /\b(falta|queda)\w*.*\b(propuesta|borrador|learning|agreement|acuerdo)\b/,
      2,
    ],
    [/\b(version|versiones)\b/, 2],
    [
      /\bcomo (va|esta|llevo|tengo) (mi|la|el) (propuesta|borrador|learning|acuerdo)/,
      3,
    ],
    [/\b(seleccion|lista) de asignaturas\b/, 1.5],
    [/\b(asignaturas?|materias?)\b.*\b(falta|queda)n?\b.*\bpor\b/, 3],
  ],
  why: [
    // «¿Qué asignaturas mías no salen en Lovaina?»
    [
      /\b(que|cuales)( \w+)? (asignaturas|materias)( mias| tengo que)? (no|que no) (me )?(salen|aparecen|estan|tienen)\b/,
      6,
    ],
    [
      /\bdiferencia.*\b(recomendad[oa]s?|condicional(es)?|evaluar|candidatas?)\b/,
      7,
    ],
    [/\bpor que\b/, 2],
    [/\b(motivo|razon|a que se debe|a que viene)\b/, 2.5],
    // The words of a state, as the pages write them.
    [/\bno se puede comprobar\b/, 3],
    [/\b(explica|explicame|explicar|entiendo|significa|quiere decir)\b/, 1.5],
    [
      /\b(condicional(es)?|sin evaluar|no evaluad[oa]s?|sin candidat[oa]s?)\b/,
      2.5,
    ],
    [/\b(ningun|ninguna|no \w+|sin) (\w+ )?(candidat[oa]s?|equivalencia)\b/, 2],
    [/\bcomo (asi )?que\b/, 2.5],
    [/\bque (tengo que|hay que|debo) (mirar|revisar|comprobar)\b/, 2.5],
    [
      /\bno (esta|sale|aparece|se ha|han|ha|sido) ?(\w+ )?(evaluad|analizad|recomendad)/,
      2.5,
    ],
    [/\b(evaluad[oa]s?|recomendad[oa]s?|recomienda)\b/, 1],
  ],
  fit: [
    [
      /\b(encaja|encajan|encajar|encajaria|cuadra|cuadran|pega|casa|casan|encaje)\b/,
      3,
    ],
    [
      /\b(equivale|equivalen|equivalente|equivalentes|equivalencia|equivalencias|equiparar|correspondencia|corresponde|corresponden)\b/,
      3,
    ],
    // «Dime las recomendadas», but not «¿por qué no salen recomendadas?».
    [
      /\b(las|los|cuales|que|asignaturas|cuantas|hay|tengo) (\w+ )?recomendad[oa]s\b/,
      3,
    ],
    [/\b(alternativa|alternativas|sustitu\w+|reemplaz\w+)\b/, 2.5],
    [/\b(se parece|parecid[oa]s?|similar(es)?|coincide|coinciden)\b/, 2.5],
    [
      /\bque (puedo|podria|podemos) (cursar|coger|hacer|estudiar|dar|elegir|ver) (en|alli|alla|ahi|por|para|en vez|a cambio)/,
      3,
    ],
    [/\b(cursar|coger|dar|hacer|estudiar) (en vez|en lugar|a cambio) de\b/, 3],
    [
      /\bque asignaturas? (hay|tienen?|ofrecen?|puedo|podria|cojo|elijo|me)\b/,
      2.5,
    ],
    [/\bpor (cual|que asignatura|cuales) (la|lo|se)?\b/, 2],
    [/\b(sirve|sirven|vale|valen|valdria|serviria)\b.*\b(para|por|como)\b/, 2],
    [/\b(cuantas?|cuantos|cuales|que) me recomiendan\b/, 3],
    [/\bse quedan? (sin|fuera)\b/, 3],
    [/\bcubiert[oa]s?\b/, 2.5],
    [/\bque (me )?(vale|valdria|sirve|serviria)\b/, 2.5],
    [/\b(emparej\w+|calz\w+|calc[ea]n?|empalm\w+|parecen)\b/, 3],
    [
      /\bque (asignaturas?|materias?|ramos?|cursos?) .*(alla|alli|ahi|puedo|podria|tomar|cursar)/,
      2.5,
    ],
    [/\b(tomar|cursar|coger|llevar)\b.*\b(asignaturas?|materias?|ramos?)\b/, 2],
  ],
  guides: [
    [/\bguias? (de|del) \w+/, 0.5],
    [
      /\b(guia|guias|temario|temarios|silabo|silabos|syllabus|programas? docentes?|fichas? docentes?|programas? de (la|las|mis))\b/,
      2.5,
    ],
    [
      /\b(falta|faltan|tengo|teneis|teneis|tienes|hay|estan?|publicad\w+|ver|leido)\b.*\b(guia|guias|temario)/,
      1,
    ],
  ],
  credits: [
    [/\b(credito|creditos)\b/, 3],
    [/\bcuantos\b.*\b(creditos|llevo|sumo|tengo|son)\b/, 1],
    [/\bcarga (academica|total|minima)\b/, 2],
    // The answer is the list of what has been chosen.
    [/^(que|cuales|cuantas) (asignaturas|materias) (tengo|llevo)$/, 5],
    [
      /\b(cuantas|que|cuales) (son )?(mis )?(asignaturas|materias)\b.*\b(elegidas?|elegido|seleccionadas?|escogidas?|puestas?|apuntadas?)\b/,
      5,
    ],
  ],
  missing: [
    // It asks for what is left, not for the list of what has been chosen.
    [/\b(falta|queda)n? (\w+ )?creditos?\b/, 9],
    [/\bcreditos? (que )?(me |nos )?(falta|queda)n?\b/, 9],
    [/\bno (me )?(llego|alcanzo|llega|alcanza)n? .*\bcreditos?\b/, 9],
  ],
  deadlines: [
    [
      /\b(plazo|plazos|fecha|fechas|limite|deadline|calendario|convocatoria)\b/,
      3,
    ],
    [
      /\b(cuando|hasta cuando|que dia|cuantos dias|cuanto (tiempo )?(queda|falta|tengo))\b/,
      2.5,
    ],
    [
      /\b(cierra|cierran|abre|abren|acaba|termina|vence|caduca|solicitar|solicitud|entregar?)\b/,
      1,
    ],
    [/\b(se me pasa|llego tarde|a tiempo)\b/, 2],
    [/\b(ultimo dia|nominaci\w+)\b/, 3],
  ],
  compare: [
    [
      /\b(comparar?|comparacion|comparame|comparalos|compararlos|comparativa|comparando)\b/,
      4,
    ],
    [/\b(diferencia|diferencias)\b/, 3.5],
    [/\b(frente a|versus|contra)\b/, 3],
    [
      /\b(cual|que|donde) (de (los|las|mis) )?(\w+ )?(destinos?|universidad(es)?|ciudad(es)?|opcion)?.*\b(mejor|conviene|interesa|elijo|elegir|gana)\b/,
      3,
    ],
    [
      /\bque (destino|universidad|ciudad|sitio)\b.*\b(mejor|mas|encaja|cubre|elijo|elegir|conviene|recomiend\w+)\b/,
      4,
    ],
    [/\b(mejor|peor|mas creditos|cubre mas|me conviene)\b/, 1],
    [/\b(entre|los dos|ambos)\b/, 1.5],
    [/\b(lado a lado|cara a cara|uno al lado)\b/, 4],
    [/\bque (me )?(recomiendas?|aconsejas|sugieres|recomendais)\b/, 4],
    [
      /\b(cual|que) (de )?(mis |los |estos )?(\w+ )?(destinos|universidades|ciudades)\b.*\bmas\b/,
      5,
    ],
  ],
  questions: [
    [
      /\b(pregunta|preguntas|preguntar|preguntarle|pregunto|preguntarles)\b/,
      2.5,
    ],
    [/\b(duda|dudas)\b/, 2.5],
    [/\b(coordinador|coordinadora|coordinacion|tutor|tutora|tutoria)\b/, 2],
    [/\bcoordina\b/, 2],
    [
      /\bque (me )?(falta|queda)n?( por)? (mirar|revisar|aclarar|resolver|ver)\b/,
      4,
    ],
    [
      /\b(aclarar|consultar|comentar|preguntar|decir|decirle|digo)\b.*\b(coordina\w*|tutor\w*)\b/,
      2,
    ],
    [
      /\b(prepara\w*|lista|llevar|consultar|comentar|decirle|aclarar|resolver)\b/,
      0.5,
    ],
    [/\bque (le )?(pregunto|digo|consulto|comento) (a|al)\b/, 2],
  ],
  rules: [
    // What the student has chosen says nothing of what has to be taken.
    [
      /\bcuantos creditos (me )?(tengo que|hay que|debo|deberia|puedo|se pueden?|necesito|dejan|permiten)\b/,
      7,
    ],
    [/\b(norma|normas|normativa|normativas|reglamento|regla|reglas)\b/, 3.5],
    [/\b(requisito|requisitos)\b/, 2.5],
    [
      /\b(minimos?|maximos?|como mucho|al menos|cierto numero)\b.*\bcreditos?\b|\bcreditos?\b.*\b(minimos?|maximos?|como mucho|al menos)\b/,
      5,
    ],
    [
      /\b(segun|dice|exige|exigen|obliga|obligan|pide|piden|permite|deja|dejan)\b.*\b(universidad|facultad|escuela|centro)\b|\b(universidad|facultad|escuela|centro)\b.*\b(exige|obliga|pide|permite|deja|dice)\b/,
      5,
    ],
    // «¿Puedo irme con menos de 24 créditos?» is a limit, not a count.
    [
      /\b(puedo|podria|se puede|hay que|tengo que|dejan)\b.*\b(menos|mas) de \d+ (creditos?|ects)\b/,
      5,
    ],
    [/\bsegun (la|las) norma/, 5],
    [/\b(minimo|maximo) de\b/, 1],
    [/\b(obligatori[oa]|exige|exigen|permite|permiten)\b/, 1.5],
  ],
  analysis: [
    [/\b(analisis|analizad[oa]s?|analizando|motor)\b/, 2.5],
    [/\b(resultado|resultados)\b/, 2.5],
    [
      /\b(como va|ha terminado|esta list[oa]|cuanto tarda|estado|termina|ya esta|tarda|fallado|fallo)\b.*\b(analisis|analiz)/,
      2,
    ],
    [
      /\b(analisis|analiz\w+)\b.*\b(terminado|list[oa]|tarda|tardar|estado|acabado|fallado|fallo|hecho)\b/,
      2,
    ],
    [/\bcuando\b.*\banalisis\b/, 4],
    [/\b(falta|queda)n?( por| de| sin)? analizar\b/, 4],
    [/\bque tal (va|esta|anda|sigue)\b/, 3],
    [/\bcomo (funciona|haceis|se hace) (el|un|vuestro) analisis\b/, 1],
    [/\b(resumen|resume|resumeme|resumir)\b/, 3],
    [/\bmis destinos\b/, 2],
    [
      /\b(destinos|universidades|ciudades)\b.*\b(guardad\w+|tengo|llevo|he puesto|puestos|elegid\w+)\b/,
      2.5,
    ],
    [/\b(en que estado|como (va|esta|anda) lo)\b/, 3],
    [/\b(ha terminado|termino|acabo|acabado|sigue|esta) (de )?analiz/, 3],
  ],
  sources: [
    [
      /\b(que (mira|comprueba|compara|tiene en cuenta)|como (se hace|haceis|funciona)) (el|un|los) analisis\b/,
      8,
    ],
    [
      /\bcomo (se |lo )?(calcul\w+|sac\w+|obt\w+|gener\w+|elabor\w+|funciona\w*|haces|haceis|hacen)( \w+)? (recomendaci\w+|equivalencias?|encajes?|candidatas?)\b/,
      7,
    ],
    [/\bde donde (sac\w+|sale|salen|viene|vienen|coge\w*)\b/, 5],
    [/\b(que|cuales) (son )?(vuestras |tus )?fuentes\b/, 5],
    [
      /\b(origen|procedencia) de (la |los |esta |estos )?(informacion|datos)\b/,
      5,
    ],
  ],
  decision: [
    [/\b(convalid\w+)\b/, 3.5],
    [/\b(reconoc\w+)\b/, 3],
    [/\b(aprob\w+|aprueb\w+)\b/, 2.5],
    [/\b(acept\w+)\b/, 3],
    [/\b(quien|como se) (lo )?(decide|firma|aprueba|valida|acepta)\b/, 5],
    [
      /\b(decide|garantiz\w+|valida|validar|oficial|vinculante|definitiv[oa])\b/,
      2.5,
    ],
    [/\b(me l[oa]s? (van a )?(dan|dar|dejan|dejar|cogen|pasan|ponen))\b/, 3],
    [/\b(seguro que|es seguro|fijo que)\b/, 2.5],
    [/\b(fiables?|fiar|fiarme|me fio|confiar|confio|de fiar)\b/, 4],
    [/\b(ultima palabra|visto bueno|validez|luz verde)\b/, 4],
  ],
  abilities: [
    // Asked to Erasmo; the doubts for the coordinator are another thing.
    [
      /\b(que|cuales|sobre que|de que) (cosas |preguntas |tipo de (cosas|preguntas) )?((te )?(puedo|podria|se puede|podemos) (preguntarte|consultarte|pedirte|hacerte)|te (puedo|podria|podemos) (preguntar|consultar|pedir|hacer)|(puedo|se puede) preguntar$)/,
      9,
    ],
    [/\bque preguntas (respondes|contestas|entiendes|sabes)\b/, 9],
    [
      /\b(que|en que) (sabes|puedes|podes|eres capaz)( tu)?( hacer| hacerme| ayudar\w*| decirme| responder| contestar| contarme)?\b/,
      4,
    ],
    [/\b(quien|que) (eres|sos)\b/, 5],
    [
      /\b(eres|hay) (un|una|humano|persona|real|ia|robot|bot|inteligencia|alguien)\b/,
      4,
    ],
    [/\b(para que (sirves|sirve|vales)|como funcionas?|como (te )?uso)\b/, 4],
    [/^(ayuda|help|ayudame|socorro|menu|opciones|comandos)$/, 5],
    [/\bpuedes ayudar\w*$/, 4],
    [/\b(guardas|guardais|privad\w+|privacidad|mis datos|quien (lee|ve))\b/, 3],
    [
      /\bque (hace|ofrece|es) ((esta |la )(plataforma|web|pagina|app)|esto|erasmust?)$/,
      4,
    ],
    [/\bque no (puedes|sabes)\b/, 4],
    [/\b(no puedes|no sabes)( hacer)?$/, 5],
    [/\b(lo|la|los|las|esto|quien) (ve|ven|lee|leen|vera|veran)\b/, 4],
    [/\b(limitaciones|limites tuyos|cualquier cosa)\b/, 4],
    [
      /\b(sabes|eres capaz de|puedes) (responder|contestar|resolver|entender)\b/,
      3,
    ],
    [/\b(esta|la) (web|plataforma|pagina|app) (puede|sirve|hace|me)\b/, 3.5],
  ],
  action: [
    // «¿A quién le mando la propuesta?» asks where it goes, not how it is.
    [
      /\b(a quien|a donde|adonde|donde) (se )?(la |lo |le |les )?(mand|envi|entreg)\w+/,
      7,
    ],
    [/\bpuedo (cambiar|quitar|borrar|anadir|repetir|guardar|descargar)\b/, 4],
    // The period of the stay, which is part of the profile.
    [/^(\w+ )?(el )?(primer|segundo|1|2|1er|2o) (cuatrimestre|semestre)$/, 4],
    [
      /^(por favor )?(me )?(puedes |podrias |quiero que |eres capaz de |necesito que |haz que )?(guarda(me|lo|la)?|borra(me|lo|la)?|elimina(me|lo|la)?|quita(me|lo|la)?|anade(me|lo|la)?|agrega(me|lo|la)?|mete(me|lo|la)?|envia(me|lo|la|le|les)?|manda(me|lo|la|sela|selo)?|cambia(me|lo|la)?|analiza(me|lo|la)?|crea(me|lo|la)?|descarga(me|lo|la)?|genera(me|lo|la)?|rellena(me|lo|la)?|haz(me|lo|la)?|monta(me|la|lo)?|elige(me)?|escoge(me)?|solicita(me)?|modifica(me)?|repite(me)?|lanza(me|lo)?|pon(me|lo|la)?|manda(le|les)|pide(me|lo)?|baja(me|lo)?)\b/,
      4,
    ],
    [
      /\b(puedes|podrias|quiero|quisiera|necesito|como|me gustaria|eres capaz de) (puedo |puedes )?(que )?(yo )?(se )?(rellenar|subir|guardar|guardo|guardes|borrar|borro|borres|eliminar|elimino|quitar|quito|quites|anadir|anado|anadas|meter|enviar|envio|envies|mandar|mando|mandes|cambiar|cambio|cambies|analizar|analizo|analices|crear|creo|crees|descargar|descargo|descargues|generar|hago|hacer|montar|monto|elegir|elijo|solicitar|modificar|modifico|repetir|repito|preparar|preparo|bajar|bajo|imprimir|exportar|unir|uno)(me|te|lo|la|los|las|melo|mela)?\b/,
      3.5,
    ],
  ],
};

/** Subjects the platform does not cover, with words that only mean that. */
const OUTSIDE_RULES: Record<Outside, RegExp> = {
  guideUpload:
    /\b(subir|subo|adjunt\w+|cargar|enviaros|pasaros|aportar)\b.*\b(guia|guias|pdf|temario|archivo|documento)s?\b/,
  money:
    /\b(beca|becas|dinero|ayuda economica|ayudas economicas|financi\w+|cuesta|caro|cara|barat[oa]|precio|precios|presupuesto|euros|pagan|matricula|gastos|coste)\b/,
  housing:
    /\b(piso|pisos|alojamiento|residencia|residencias|alquiler|alquilar|habitacion|habitaciones|vivir|compartir piso|donde duermo|casa)\b/,
  papers:
    /\b(visado|visa|pasaporte|dni|nie|seguro medico|tarjeta sanitaria|seguro de (viaje|salud|accidentes)|sanidad|medico|vacunas?|permiso de residencia|certificado de estancia|vuelo|vuelos|billete|billetes|avion|tren)\b/,
  language:
    /\b(b1|b2|c1|c2|toefl|ielts|cambridge|certificado de idioma|nivel de (idioma|ingles|italiano|frances|aleman|portugues|polaco)|curso de idiomas?|examen de (idioma|ingles)|traduce|traducir|nivel de idioma)\b/,
  grades:
    /\b(notas? (media|minima|necesaria|de acceso)|que nota|notas|calificacion|calificaciones|media (del|de) expediente|expediente|suspend\w+|suspenso|como se pasan las notas)\b/,
  teaching:
    /\b(examen|examenes|horarios?|profesor\w*|profes?|dificil(es)?|facil(es)?|dificultad|las clases|dan clase|presencial(es)?|online|en (ingles|italiano|frances|aleman|portugues|polaco|checo)|que idioma|idioma de docencia|en (el )?(primer|segundo) (cuatri|se)mestre)\b/,
  places:
    /\b(plazas?|hay sitio|nota de corte|admiten|admitid[oa]s?|admision|me cogeran)\b/,
  message:
    /\b(escrib\w+|contact\w+|habl\w+|llam\w+|correo|email|mail|telefono|whatsapp|mensaje|mensajes)\b.*\b(coordina\w+|tutor\w*|universidad|oficina|alguien|persona|profesor\w*|secretaria|humano|companer\w+|estudiantes)\b|\b(telefono|correo|email|mail|whatsapp) (de|del)\b|\bquien es (el|la|mi) (coordina|tutor)\w*/,
  life: /\b(fiesta|fiestas|clima|frio|calor|llueve|tiempo hace|comida|restaurantes?|turismo|visitar|viajar|ligar|discotecas?|marcha|ambiente|seguridad ciudadana|transporte)\b/,
  other:
    /\b(chiste|poema|cancion|futbol|receta|receta|deberes|ejercicios?|resuelve|capital de|presidente|trabajo de fin|tfg|tfm|practicas en empresa|programa(me)? (un|en)|codigo en|horoscopo|bitcoin|pelicula|serie)\b/,
};

const WHAT_IS =
  /\b(que (es|son|significan?|quieren? decir)|en que consisten?|definicion de|define)\b/;
const GONE =
  /\b(cancel(a|an|en|aran|aron|ada|ado)|anul(an|en|aran|aron|ada)|quit(an|en|aran|aron)|(ha|han) (quitado|retirado|eliminado|anulado)|retir(an|en|aran|aron)|elimin(an|en|aran|aron)|se ca(e|en|yera)|desaparecen?|ya no (la |se )?(ofrecen?|imparten?|dan?|abren?))\b/;
/** «¿Qué asignaturas han quitado?» asks for a list that nobody has. */
const ASKS_WHICH = /^(que|cuales) (asignaturas|materias)\b|\bpor que\b/;
const A_COURSE = /\b(asignaturas?|materias?|curso)\b/;

const AGREEMENT =
  /\b(learning|agreement|acuerdo( de (estudios|aprendizaje)| academico)?)\b/;
const SIGNS = /\b(firm\w+|aprueban?|aprobar(lo)?|autoriz\w+|visto bueno)\b/;
const CHANGES = /\b(cambi(ar|arlo|o|os|arla|arlas)|modific\w+)\b/;
const CHANGES_ANOTHER =
  /\bcambi\w+ (de|el|la|mi) (destino|universidad|ciudad|idioma|carrera|grado|plan|pais)\b/;
const ENDS_CHANGING =
  /\b(cambiar|cambios?|modificar|modificaciones)( (algo|cosas|alli|una vez alli))?$/;
const A_DATE =
  /\b(cuando|que (dia|mes|fecha|plazo)|plazo|fecha (limite|tope)|cuanto tiempo|cuant[oa]s (dias|semanas|meses))\b/;
const HANDS_IN = /\b(entreg|present|envi|mand)\w*/;

/** Already at the destination, or on the way. */
const AWAY =
  /\b(una vez|cuando (llegue|este|empiece)|durante|estancia|estando|alli|alla|a mitad)\b/;

/**
 * What is asked about a word or a situation, not about the student's data:
 * «¿qué es un ECTS?» is not «¿cuántos ECTS llevo?».
 */
/** What a thread was about, in the words that a question would name it with. */
const THREADS: Partial<Record<Explanation, string>> = {
  agreement: "learning agreement",
  agreementSigns: "learning agreement",
  agreementChanges: "learning agreement",
  credits: "un credito",
  yearCredits: "un credito",
};

/** «¿Y quién lo firma?», after the Learning Agreement has been explained. */
export function goneOn(
  text: string,
  before: Explanation,
  clues: Clues,
): Explanation | undefined {
  const thread = THREADS[before];
  // It brings its own subject.
  if (!thread || NAMES_ITS_OWN.test(text)) return undefined;
  const asked = text
    .replace(/\b(firm|aprob|aprueb|cambi|modific)([a-z]+?)(lo|la)\b/g, "$1$2")
    .replace(/^(y|e|o|pero|vale)( (y|ahora))? /, "")
    .replace(/\bpara que sirven?\b/, "que es");
  const whole = `${asked} ${thread}`;
  const about = explanationIn(whole, clues);
  return about && covers({ explain: about }, whole, clues) ? about : undefined;
}

const AGREEMENT_DATES: Understood = {
  intent: "deadlines",
  agreementDates: true,
  score: 9,
  margin: 9,
  near: [],
};
const ONLY_A_DATE =
  /^((y|e|o|pero|vale) )?(eso )?(hasta )?(cuando|que (dia|mes|fecha|plazo)|(el |cual es el )?plazo|cuanto tiempo)( (es|eso|tengo|hay))?$/;

/**
 * «¿Hasta cuándo?» is about what came before: the dates of a call are no
 * answer when that was changing the Learning Agreement, or a grant.
 */
export function dateOf(text: string, last: Ask): Understood | undefined {
  const about = last.explanation;
  if (
    !A_DATE.test(text) ||
    NAMES_ITS_OWN.test(text.replace(/\b(plazo|fecha)\b/g, "")) ||
    !covers(
      { explain: "agreementChanges" },
      text.replace(/\bque plazo\b/, "plazo"),
    )
  )
    return undefined;
  if (about === "agreementChanges" || about === "cancelled")
    return {
      intent: "explain",
      explanation: "agreementChanges",
      score: 9,
      margin: 9,
      near: [],
    };
  if (about === "agreement" || about === "agreementSigns")
    return AGREEMENT_DATES;
  if (!ONLY_A_DATE.test(text) || HAS_DATES.has(last.intent)) return undefined;
  return { intent: "unknown", score: 0, margin: 0, near: ["deadlines"] };
}
const HAS_DATES: ReadonlySet<Intent> = new Set([
  "deadlines",
  "next",
  "proposal",
]);

const NAMES_ITS_OWN =
  /\b(propuestas?|borrador|creditos?|plazos?|fechas?|guias?|normas?|analisis|asignaturas?|materias?|destinos?|dudas?|learning|agreement|notas?|becas?|perfil|cuenta)\b/;

function explanationIn(text: string, clues: Clues): Explanation | undefined {
  if (
    (clues.course || A_COURSE.test(text)) &&
    GONE.test(text) &&
    !ASKS_WHICH.test(text)
  )
    return "cancelled";
  if (clues.course) return undefined;
  // The conversation is another thing: `abilities` says what becomes of it.
  if (
    !/\b(escribo|conversacion|chat|preguntas?|hablo|digo|leeis|lo que)\b/.test(
      text,
    )
  ) {
    if (
      /\b(ve|ven|ver|vera|veran|lee|leen|leer|acceder|accede|acceden|acceso)\b.*\b(mis datos|mi (propuesta|perfil|borrador|informacion|analisis))\b/.test(
        text,
      ) &&
      (/\b(quien|quienes|alguien)\b/.test(text) ||
        /\b(universidad|coordina\w+|tutor\w*|profesor\w*|estudiantes?|companer\w+|gente)\b/.test(
          text,
        ))
    )
      return "privacyWho";
    if (
      /^(la )?(privacidad|politica de privacidad)$|\b(que|donde|como) .*\b(guardais|guardan|almacen\w+|conserv\w+|proteg\w+)\b.*\bdatos\b|\bque (datos|informacion) (mia |mios |personales )?(guardais|guardan|teneis|almacen\w+)\b/.test(
        text,
      )
    )
      return "privacy";
  }
  const agreement = AGREEMENT.test(text);
  if (
    CHANGES.test(text) &&
    !CHANGES_ANOTHER.test(text) &&
    (agreement ||
      (A_COURSE.test(text) && (AWAY.test(text) || A_DATE.test(text))) ||
      (A_DATE.test(text) && ENDS_CHANGING.test(text)))
  )
    return "agreementChanges";
  if (
    (agreement && SIGNS.test(text) && !/\bmi\b/.test(text)) ||
    /^quien(es)? (lo |tiene que |tienen que )?firman?r?$/.test(text)
  )
    return "agreementSigns";
  if (
    clues.destinations === 0 &&
    /\bcuantos creditos (son|tiene|hay en|lleva|vale)( por)?( un| el| cada)? (curso|ano)\b/.test(
      text,
    )
  )
    return "yearCredits";
  if (
    /\b(cambi(a|an|e|en|ara|aran|aron)|actualiz(a|an|en|aran)|modific(a|an|en|aran))\b.*\b(guias?|temarios?)\b/.test(
      text,
    )
  )
    return "guideChanged";
  if (/\bcuanto (tiempo )?(tard\w+|dura)\b.*\banali[sz]/.test(text))
    return "analysisTime";
  if (
    clues.destinations === 0 &&
    /\b(que|cuales) (destinos|universidades|ciudades|paises|sitios) (puedo|podria|hay|existen|tengo disponibles)\b(?!.*\b(mejor|mas|guardad\w+)\b)/.test(
      text,
    )
  )
    return "destinations";
  if (
    /^((a )?cuantas horas (son|es|tiene|vale)n? (\w+ )?creditos?|(que|cuanto) vale un creditos?)$/.test(
      text,
    )
  )
    return "credits";
  if (!WHAT_IS.test(text)) return undefined;
  if (/\bsin candidat[oa]s?$/.test(text)) return "uncovered";
  if (
    /\b(learning|agreement|acuerdo de (aprendizaje|estudios)|acuerdo academico)$/.test(
      text,
    )
  )
    return "agreement";
  if (
    /\b(es|son|significan?|decir|consisten?|de|define)( eso de| lo de)?( un| el| los| cada)?( creditos?)+( europeos?)?$/.test(
      text,
    )
  )
    return "credits";
  return undefined;
}

const PLACE_RULES: readonly (readonly [Place, RegExp])[] = [
  ["map", /\bmapa\b/],
  ["saved", /\b(guardad[oa]s?|favorit[oa]s?|finalistas)\b/],
  ["compare", /\b(comparar|comparacion|comparador|frente a frente)\b/],
  ["documents", /\b(documento|documentos|pdf|pdfs|descargas|archivos)\b/],
  [
    "proposals",
    /\b(propuesta|propuestas|borrador|borradores|learning|agreement|acuerdo|version|versiones)\b/,
  ],
  ["ownGuides", /\bmis guias\b|\bguias? de mis asignaturas\b/],
  ["guides", /\b(guia|guias|citas|fuentes)\b/],
  ["rules", /\b(norma|normas|normativa|reglamento)\b/],
  ["catalog", /\bcatalogo\b/],
  ["deadlines", /\b(plazo|plazos|calendario|fecha|fechas)\b/],
  ["engine", /\b(analisis|analizar|resultados?|motor)\b/],
  [
    "choose",
    /\b(elegir|cambiar|editar|seleccion\w*|anadir|quitar|escoger) (\w+ )?asignaturas?\b|\bmis asignaturas\b/,
  ],
  [
    "plan",
    /\b(plan de estudios|mi plan|semestre|unir|asignaturas?|equivalencias?)\b/,
  ],
  [
    "settings",
    /\b(ajustes|contrasena|seguridad|borrar mi cuenta|eliminar mi cuenta|verificacion|mi cuenta)\b/,
  ],
  ["profile", /\b(perfil|grado|carrera|periodo|idiomas?)\b/],
  [
    "explorer",
    /\b(destino|destinos|explorador|universidades|ciudades|buscador)\b/,
  ],
  ["home", /\b(inicio|portada|pagina principal|principio)\b/],
];

/** What the student wants done, most precise first. */
const TASK_RULES: readonly (readonly [Task, RegExp])[] = [
  ["account", /\b(cuenta|contrasena|sesion)\b/],
  ["send", /\b(envi\w+|mand\w+|entreg\w+)\b/],
  ["remove", /\b(borr(a|o|ar)|elimin\w+|quit\w+)(me|lo|la)?\b/],
  ["pdf", /\b(pdf|descarg\w+|bajar|bajo|bajame|imprimir|exportar)\b/],
  ["analyse", /\b(analiz\w+|analisis|repet\w+|repit\w+)\b/],
  [
    "proposal",
    /\b(propuesta|borrador|version|unir|uno|equivalencias?|learning|agreement|acuerdo)\b/,
  ],
  [
    "save",
    /\b(destinos?|universidad|ciudad|guardad[oa]s?|favorit[oa]s?|lista)\b/,
  ],
  ["courses", /\b(asignaturas?|materias?|seleccion)\b/],
  ["profile", /\b(perfil|grado|carrera|periodo|(cuatri|se)mestre|curso)\b/],
];

export const taskIn = (text: string): Task | undefined =>
  TASK_RULES.find(([, pattern]) => pattern.test(text))?.[0];

const WHERE =
  /\b(donde (esta|estan|veo|encuentro|puedo|se|miro|busco|consulto|aparece|aparecen|salen|sale|tengo|cambio|edito|guardo|descargo|elijo|pongo)|en que (parte|pagina|apartado|sitio|seccion|pantalla)|como (llego|voy|entro|accedo|encuentro)|llevame|abre(me)?|abrir|^(quiero )?ir a|ensename|muestrame|no encuentro|(?<!\bno )quiero (ver|ir|entrar))\b/;

const GREETING =
  /^(hola|buenas|buenos dias|buenas tardes|buenas noches|hey|ey|hi|hello|que tal|como estas|gracias|muchas gracias|mil gracias|vale|ok|okey|perfecto|genial|adios|hasta luego|hasta manana|chao|chau|bien|eso es todo|nada mas|era eso|grax|listo|entendido)( (erasmo|gracias|eso es todo|es todo|ya esta|nada mas|era eso|de momento|por ahora|hola|que tal|buenas|muchas|por todo|por la ayuda|crack|tio|tia|a todos|como estas|vale|ok|perfecto|genial|adios|grax|me (ha servido|has ayudado|sirve)|un monton|mucho|de nuevo|hasta luego|chao|eres de (gran|mucha) ayuda|eres genial))*$/;

export type Understood = {
  intent: Intent;
  place?: Place;
  outside?: Outside;
  task?: Task;
  explanation?: Explanation;
  /** Of the winner and the next one, to know how sure it is. */
  score: number;
  margin: number;
  /** Subjects it names, for when there is no answer to what it asks of them. */
  near: Intent[];
  /** The only close answer, which may not be what is asked. */
  perhaps?: true;
  /** The date asked for is that of the application. */
  applying?: true;
  /** A date of the Learning Agreement, without saying to do what with it. */
  agreementDates?: true;
  /** What it asks of a subject without data. */
  aspect?: Aspect;
};

export const placeIn = (text: string): Place | undefined =>
  PLACE_RULES.find(([, pattern]) => pattern.test(text))?.[0];

/** The subjects without data it names, when it is about nothing else. */
export function outsideIn(text: string): Outside | undefined {
  const found = topicsIn(text);
  return isOnly(found, text) ? found[0] : undefined;
}

const topicsIn = (text: string): Outside[] =>
  (Object.keys(OUTSIDE_RULES) as Outside[]).filter((key) =>
    OUTSIDE_RULES[key].test(text),
  );

/** To ask for a place has its date in the call, which is among the dates. */
const APPLYING =
  /\b(plazos?|cuando|fechas?|ultimo dia|que dia|limite)\b.*\b((solicit\w+|pedir|pido|apunt\w+|inscri\w+|postul\w+)\b.*\b(plaza|erasmus|movilidad|intercambio)|(solicitar|solicitud|inscribir(me|se)|inscripcion|apuntar(me|se)))\b/;

/** `text`: plain words, without the names of courses and destinations. */
export function classify(text: string, clues: Clues): Understood {
  // «Bolonia, ¿qué tal?» is no greeting.
  const named = clues.course || clues.destinations > 0;
  if (GREETING.test(text) && !(named && /\bque tal\b/.test(text)))
    return { intent: "greeting", score: 5, margin: 5, near: [] };

  const explanation = explanationIn(text, clues);
  if (explanation && covers({ explain: explanation }, text, clues))
    return { intent: "explain", explanation, score: 9, margin: 9, near: [] };

  if (asksToDecide(text))
    return { intent: "decision", score: 9, margin: 9, near: [] };
  // To hand it in and to change it have different dates.
  if (
    AGREEMENT.test(text) &&
    A_DATE.test(text) &&
    !HANDS_IN.test(text) &&
    !SIGNS.test(text) &&
    covers("deadlines", text, clues)
  )
    return AGREEMENT_DATES;

  const topics = topicsIn(text);
  if (
    APPLYING.test(text) &&
    topics.every((topic) => topic === "places") &&
    covers("deadlines", text, clues)
  )
    return {
      intent: "deadlines",
      applying: true,
      score: 9,
      margin: 9,
      near: [],
    };

  const scores = new Map<Intent, number>();
  const add = (intent: Intent, weight: number) =>
    scores.set(intent, (scores.get(intent) ?? 0) + weight);
  for (const [intent, rules] of Object.entries(RULES) as [
    keyof typeof RULES,
    readonly Rule[],
  ][])
    for (const [pattern, weight] of rules)
      if (pattern.test(text)) add(intent, weight);

  const has = (intent: Intent) => (scores.get(intent) ?? 0) > 0;

  // What the question names says as much as its words.
  if (clues.course && has("why")) add("why", 2);
  if (clues.course && has("fit")) add("fit", 1);
  if (clues.course && clues.destinations === 1 && !has("why")) add("fit", 1.5);
  if (clues.course && /\bque (hago|puedo hacer) con\b/.test(text))
    add("why", 6);
  if (clues.destinations >= 2) add("compare", 2.4);
  if (clues.destinations === 1 && has("fit")) add("fit", 1);
  // «¿Qué me recomiendas en Bolonia?» and «¿qué me queda por hacer allí?».
  const there = clues.destinations === 1;
  if (there && /\bque (me )?(recomiendas?|aconsejas|sugieres)\b/.test(text))
    add("fit", 6);
  if (there && /\bque (me )?(falta|queda)n?( por)? hacer\b/.test(text))
    add("proposal", 6);

  const outside = isOnly(topics, text) ? topics[0] : undefined;
  // «¿Qué nivel de idioma exige mi universidad?» has an answer in its rules.
  if (outside)
    add(
      "outside",
      (scores.get("rules") ?? 0) >= 5
        ? 1
        : // «¿Qué puedo cursar en inglés?»: a list would say that all of it is.
          outside === "teaching"
          ? 9
          : 4.5,
    );

  const place = placeIn(text);
  if (WHERE.test(text)) add("where", place ? 5.5 : 2);

  // «Las citas de Redes en Bolonia» are in its answer, not in a page.
  if (clues.course && place === "guides" && /\b(citas?|fuentes?)\b/.test(text))
    add("fit", 7);

  // «¿Me convalidan…?» asks who decides; «¿por qué…?» asks for the reasons.
  if (has("why") && has("decision")) add("why", 1);
  // «¿Cuántos créditos me convalidan?»: a figure would sound like a yes.
  if (has("decision") && has("credits") && /\b(convalid|reconoc)/.test(text))
    add("decision", 3);
  // «Dudas para coordinación» is one thing, not a message to write.
  if (has("questions") && /\b(dudas?|preguntas?)\b/.test(text))
    add("questions", 1);

  const task = taskIn(text);
  const ranked = [...scores.entries()].sort((a, b) => b[1] - a[1]);
  const near = ranked.map(([intent]) => intent).filter((i) => i !== "outside");
  // The subject is not the question: whoever cannot answer it stands aside,
  // and what the platform has no data of is said before anything else.
  const able = ranked.filter(
    ([intent, weight]) =>
      weight >= ENOUGH && covers(intent, text, clues) && intent !== "outside",
  );
  const [first] = ranked;
  const best =
    outside && first?.[0] !== able[0]?.[0]
      ? (["outside", scores.get("outside") ?? 0] as const)
      : able[0];
  if (!best) {
    // What has no data is not close to anything.
    const close: Covered[] =
      topics.length > 0
        ? []
        : [
            ...ranked
              .filter(([, weight]) => weight >= ENOUGH)
              .map(([intent]) => intent),
            ...(explanation ? [{ explain: explanation }] : []),
          ].filter((about) => isClose(about, text, clues));
    const [only, another] = close;
    if (!only || another)
      return { intent: "unknown", score: 0, margin: 0, near };
    return {
      ...(typeof only === "object"
        ? { intent: "explain", explanation: only.explain }
        : { intent: only }),
      perhaps: true,
      score: 0,
      margin: 0,
      near,
    };
  }
  const aspect = best[0] === "outside" ? aspectOf(text) : undefined;
  const second = ranked.find(([intent]) => intent !== best[0]);
  return {
    intent: best[0],
    ...(best[0] === "where" && place ? { place } : {}),
    ...(best[0] === "action" && task ? { task } : {}),
    ...(best[0] === "outside" && outside ? { outside } : {}),
    ...(aspect ? { aspect } : {}),
    score: best[1],
    margin: best[1] - (second?.[1] ?? 0),
    near,
  };
}
