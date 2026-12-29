import { isWrappedNamePart } from "../extraction/pii.ts";
import { isTutoringRowEnd, TUTORING_TAIL_LINES } from "./urjc-tutoring-row.ts";

// Use the same closed vocabulary for an exercise, its numbered topic and
// the purpose of an assignment. A syntactically plausible sentence with
// an unknown object or modifier is not evidence that it is impersonal.
const subject =
  /(?:actividades|casos|diseños|ejemplos|ejercicios|ensayos|experimentos|informes|lecturas|mediciones|medidas|modelos|prácticas|problemas|proyectos|pruebas|talleres|tareas|trabajos)/;
const modifier =
  /(?:(?:aplicad|escrit|geométric|práctic|teóric|técnic)[ao]s|individuales|grupales|experimentales)/;
const object = new RegExp(`^${subject.source}(?: ${modifier.source})?$`, "u");
const topic =
  /^(?:Tema|Unidad|Bloque) [1-9]\d?[.:] (\p{Lu}\p{Ll}+(?: \p{Ll}+)?)\.$/u;
const topicDescriptor =
  /(?:anterior|siguiente|posterior|inicial|final|general|com[uú]n|introductori[ao]|complementari[ao]|adicional|pr[aá]ctic[ao]|te[oó]ric[ao]|primer[ao]?|segund[ao]|tercer[ao]?|cuart[ao]|quint[ao]|sext[ao]|s[eé]ptim[ao]|octav[ao]|noven[ao]|d[eé]cim[ao])/;
const explicitTopicHeading = new RegExp(
  String.raw`^(?:(?:Tema|Unidad|Bloque|M[oó]dulo|Cap[ií]tulo|Apartado)(?:\s+${topicDescriptor.source}\.?|\s+[1-9]\d?[.:]?)|(?:Topic|Unit|Block|Module|Chapter)\s+[1-9]\d?[.:]?)$`,
  "u",
);
const explicitNameValue =
  /^(?:nombre(?:\s+y\s+apellidos)?|(?:first\s+)?name(?:\s+and\s+surname)?)\s*[:：]\s*(\S.*)$/iu;
const exercise =
  /^(?:(Método|Metodología|Ejercicios?|Actividad(?:es)?|Tareas?|Prácticas?|Materiales): )?Se (?:analizarán|compararán|diseñarán|documentarán|elaborarán|estudiarán|evaluarán|realizarán|resolverán) (?:(?:[1-9]\d?|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|varios|varias|los|las) )?(.+)\.$/u;

// A separated letter or a lower-case initial is not proof of an enumeration.
// Infinitive endings also occur in names. Require an action verb, a plural
// object in lower case and a complete sentence for an isolated list item.
const plural = /\p{Ll}{3,}[aeo]s/u;
const actionVerb =
  /(?:Analizar|Aplicar|Comparar|Describir|Diseñar|Elaborar|Evaluar|Identificar|Interpretar|Resolver|Utilizar)/;
// With an open-ended modifier, require a known object and plural agreement.
const objective = new RegExp(
  String.raw`^[dD]\. ${actionVerb.source} (?:\p{Ll}{3,}s(?: ${modifier.source})?|${subject.source} ${plural.source})\.$`,
  "u",
);
// Only inside an intact C/D/E sequence, two lower-case plurals can
// corroborate an unfamiliar object and modifier after an action verb.
const listObjective = new RegExp(
  String.raw`^[dD]\. ${actionVerb.source} ${plural.source} ${plural.source}\.$`,
  "u",
);
const researchAbbreviation =
  /^(?:\p{Lu}\p{Ll}+(?: \p{Ll}+)* )?I\+ ?D\.(?: (\p{Lu}\p{Ll}+) [1-9]\d?D\.)?$/u;
const listTopic =
  /^[dD]\. (\p{Lu}\p{Ll}+) (?:y|e|de|en|con|para) (\p{Ll}+)\.?$/u;
const nominalization = /(?:ción|sión|miento|aje|dad)$/u;
// Keep list vocabulary separate from the rules that release text after
// a personal label. A surname can also contain "de", so check both sides.
const academicNoun =
  /(?:Diseños?|Estudios?|Ensayos?|Desarrollos?|Métodos?|Técnicas?|Estructuras?|Bases?|Sistemas?|Fundamentos|\p{Lu}\p{Ll}+(?:[cs]ión|miento|[áéíóú]\p{Ll}{1,3}sis))/u;
const actionTopic = new RegExp(
  String.raw`^[dD]\. ${academicNoun.source} de ${plural.source}\.?$`,
  "u",
);

export function academicPrefix(line: string, previous: string, next: string) {
  if (objective.test(line)) return true;
  const research = researchAbbreviation.exec(line);
  if (research) return !research[1] || object.test(research[1].toLowerCase());
  const consecutive = line.startsWith("d.")
    ? /^c\. \p{L}/u.test(previous) && /^e\. \p{L}/u.test(next)
    : /^C\. \p{L}/u.test(previous) && /^E\. \p{L}/u.test(next);
  if (!consecutive) return false;
  if (listObjective.test(line) || actionTopic.test(line)) return true;
  const topic = listTopic.exec(line);
  return !!(
    topic?.[1] &&
    topic[2] &&
    object.test(topic[1].toLowerCase()) &&
    (object.test(topic[2]) || nominalization.test(topic[2]))
  );
}

function independentActivity(line: string, verified: boolean) {
  const title = topic.exec(line)?.[1];
  if (title) return verified && object.test(title.toLowerCase());
  const task = exercise.exec(line);
  // A materials entry may itself complete an unfinished assignment.
  return (
    !!task?.[2] &&
    (verified || task[1] !== "Materiales") &&
    object.test(task[2])
  );
}

function topicHeading(line: string): boolean {
  if (explicitTopicHeading.test(line)) return true;
  const title = topic.exec(line)?.[1];
  return !!title && object.test(title.toLowerCase());
}

function corroboratedPersonalValue(line: string): boolean {
  const value = explicitNameValue.exec(line)?.[1]?.trim();
  if (!value || !isWrappedNamePart(value)) return false;
  return value.split(/[ ,;]+/u).filter(Boolean).length >= 2;
}

const tutoringRole =
  /(?:tutor(?:[ií]as?|a|\/a|es|as|s)|(?:profesor(?:a|\/a)?|docente)\s+responsable(?:\s+de\s+la\s+asignatura)?|responsable\s+de\s+la\s+asignatura|(?:profesor(?:a|es|as|\/a)?|docentes?)(?=\s*[:：]\s*$))/;

export const tutoringAssignment = {
  section:
    /^IV\s*(?:\.?\s*[-–—]\s*|\.\s+)(?:contenidos?|temario|contents?)\s*[:.]?$/iu,
  nextSection:
    /^(?:V|VI|VII|VIII)\s*(?:\.?\s*[-–—]\s*|\.\s+)(?:evaluación|dedicación|tiempo de trabajo(?: del (?:alumno|alumnado|estudiante))?(?: \(\d+ ?h [^()]{1,40}\))?|volumen de trabajo|metodología(?: y plan de trabajo)?|método de evaluación|recursos(?: y materiales didácticos)?|assessment|(?:student )?workload|methodology|resources)\s*[:.]?$/iu,
  label: /^tutor[ií]as?$/iu,
  personalLabel: new RegExp(
    String.raw`^(?:${tutoringRole.source}|tutor(?!\s*[:：]\s*$))(?=\s|\p{P}|$)`,
    "iu",
  ),
  barePersonalLabel: /^tutor\s*[:：]\s*$/iu,
  topicHeading,
  corroboratedPersonalValue,
  cellLabel: new RegExp(
    String.raw`^(?:${tutoringRole.source}|tutor)(?=\s|\p{P}|$)`,
    "iu",
  ),
  opening:
    /^(?:Durante|En) (?:el|cada) per[ií]odo de prácticas,? al (?:alumno|estudiante) (?:le será asignado|se le asignará) un tutor(?:\/a)? (?:académico(?:\/a)?|docente)(?: \(por parte (?:de la [Uu]niversidad|del centro)\))? y un$/u,
  closing: new RegExp(
    String.raw`^(?:apoyo|seguimiento) para (?:sus|los|las) ${subject.source}(?: ${modifier.source})?\.$`,
    "u",
  ),
  rowEnd: isTutoringRowEnd,
  verifiedTailLines: TUTORING_TAIL_LINES,
  independentActivity,
};
