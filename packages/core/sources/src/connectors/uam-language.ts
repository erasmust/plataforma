import {
  isConditionalOrUnstructuredLanguage,
  parseLanguagesList,
} from "../extraction/html-declarations.ts";
import { normalizePiiLabel } from "../extraction/pii.ts";
import { normalizeLine } from "../extraction/text.ts";
import type {
  ConnectorExtractionProfile,
  HtmlLanguageDeclaration,
  HtmlTextAnchor,
  KeyValuePair,
  StructuredSection,
} from "../extraction/types.ts";

export const UAM_LANGUAGE_HEADING =
  /^1\.7\.?\s*idiomas?(?:\s+de\s+impartici[oó]n)?$/i;
export const UAM_LANGUAGE_LABEL =
  /^(?:1\.7\.?\s*)?idiomas?(?:\s+de\s+impartici[oó]n)?$/i;
const UAM_INSTRUCTION =
  /\b(?:impart\w*|docencia|clases?|teaching|taught|instruction)\b/u;
const UAM_LANGUAGE_CONDITION =
  /\b(?:segun|depend\w*|si|en caso de|cuando|unicamente|solo|grupos?|turnos?|semestres?|cuatrimestres?|campus|movilidad|disponibilidad|opcion(?:es)?|excepto|salvo|if|unless|when|only|groups?)\b/u;
const UAM_DELIVERY_SCOPE =
  /^(?:(?:para|en|segun)\s+(?:(?:el|la|los|las|cada)\s+)?)?(?:grupos?|turnos?|semestres?|cuatrimestres?|campus|groups?)\b|\b(?:segun|por|para cada)\s+(?:(?:el|los)\s+)?(?:grupos?|turnos?)\b/u;
const UAM_CONDITION_START =
  /^(?:seg[uú]n|depend\w*|si|en caso de|cuando|[uú]nicamente|exclusivamente|solo|excepto|salvo|if|unless|when|only)\b/iu;
const UAM_QUALIFIED_DELIVERY =
  /^(?:bajo (?:demanda|petici[oó]n|solicitud)|(?:previa|con|mediante) (?:solicitud|autorizaci[oó]n|petici[oó]n|aprobaci[oó]n)|previa confirmaci[oó]n|previo (?:acuerdo|aviso|permiso)|a (?:petici[oó]n|demanda|solicitud|convenir)|(?:on|upon) request|subject to)\b/iu;
const UAM_TEACHING_STATEMENT =
  /^(?:la (?:asignatura|materia|docencia) )?se imparte en (español|castellano|catalán|inglés|english|spanish)\.?$/iu;
const UAM_CONDITION_HEADING =
  /^(?:condiciones|alternativas)(?:\s+(?:de|para)\s+(?:la\s+)?(?:imparticion|docencia))?$/u;
const UAM_TEACHING_ACTION =
  /\b(?:impart\w*|docencia|taught|teaching|(?:recibir|asistir a) (?:la |las )?clases?|clases? (?:en|solo|unicamente)|cursar (?:la )?(?:asignatura|materia))\b/u;
const UAM_WORK_ITEM = /\b(?:trabajos?|memorias?|proyectos?|tfg|tfm)\b/u;
const UAM_WORK_NOTE =
  /\b(?:redact\w*|defens\w*|defend\w*)\b|\b(?:trabajos?|memorias?|proyectos?|tfg|tfm)\b.*\b(?:present\w*|entreg\w*|escrit[oa]s?)\b/u;
const UAM_INDIVIDUAL_WORK_FORMAT =
  /^(?:(?:la )?modalidad(?: es|:)?|(?:el trabajo|la memoria|el proyecto)(?: final)? (?:es|sera)) individual\.?$/u;
const UAM_LINKED_WORK_HEADING =
  /^\[[a-z\d]+\] *(?:(?:apoyo a(?:l)? )?trabajo (?:tutelado|(?:de )?fin de grado)|\p{L}+ a (?:la )?memoria verificada)$/u;
const UAM_LANGUAGE_NOTE =
  /^(?:(?:el|la|los|las)\s+)?(?:material(?:es)?|recursos?|bibliografia)\b/u;
const UAM_MATERIAL_AVAILABILITY_NOTE =
  /^(?:(?:el|los) )?(?:material(?:es)?|recursos?) (?:de|para la) docencia (?:esta(?:n)? disponibles?|se facilita(?:n)?) (?:solo |unicamente )?en ([\p{L}\p{M}'’-]+(?: [\p{L}\p{M}'’-]+){0,2})\.?$/u;
const UAM_MODAL_RESOURCE_NOTE =
  /^(?:por otra (?:via|parte)|por otro lado|ademas|asimismo), (?:ciertos|algunos|determinados) (?:materiales|recursos) (?:pueden|podran) ser (?:proporcionados|facilitados|ofrecidos) en (?:otras lenguas|otros idiomas)(?:, (?:principalmente|habitualmente) en [\p{L}\p{M}'’-]+(?: [\p{L}\p{M}'’-]+){0,2})?\.?$/u;
const UAM_READING_NOTE =
  /^(?:(?:las? )?lecturas? (?:de apoyo|complementarias?|suplementarias?|recomendadas?)(?: esta(?:n)? disponibles?)?|como (?:material|recurso) de apoyo se ofrece una lectura) en [\p{L}\p{M}'’-]+(?: [\p{L}\p{M}'’-]+){0,2}\.?$/u;
const UAM_OBSERVATION_LABEL = /^(?:observacion(?:es)?|notas?)\b[^:]*:\s*/u;
const UAM_LEVEL_NOTE = /\b(?:nivel(?:es)?|mcer|[abc][12])\b/u;
const UAM_UNAVAILABLE_LANGUAGE =
  /^(?:n\s*[/.]\s*d|no (?:procede|aplica|consta|(?:esta )?(?:disponible|definid[oa]|indicad[oa]|especificad[oa]|informad[oa])|se (?:ha )?(?:indic[ao]|especific[ao]|determin[ao]|defin[ei])(?:do)?|se conoce)|ningun[oa]|sin (?:especificar|determinar|definir|asignar|informacion|datos)|(?:aun )?(?:por (?:determinar|definir|concretar|especificar|confirmar)|pendiente(?: de (?:confirmar|definir|concretar|determinar))?))\.?$/u;
const UAM_PROSE_START =
  /^(?:el|la|los|las|se|es|sera|hay|puede|podra|podria|debe|debera|consulte|vease|ver|a convenir)\b/u;
const UAM_OTHER_NUMBER =
  /^(?:1\.(?!7(?:[.\s]|$))\d+(?:\.\d+)*|[2-9](?:\.\d+)*)\.?(?=\s|$)/u;
const UAM_OTHER_SECTION =
  /^(?:requisitos?|recomendaciones|contenidos?|temario|bibliografia|metodologia|evaluacion)\b/u;
const UAM_IDENTIFICATION_HEADING =
  /^(?:1\.\s*)?(?:guia docente|(?:datos|informacion|identificacion|detalles|ficha)(?:\s+(?:(?:de la )?(?:asignatura|guia docente)|generales))?)$/u;

export function normalizeLookupKey(text: string): string {
  return normalizeLine(text)
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase();
}

type LanguageLine = {
  text: string;
  start: number;
  anchor?: HtmlTextAnchor;
};

type LanguageBlock = LanguageLine & { valueText: string };

function uamLanguageLines(
  text: string,
  start: number,
  anchors: ReadonlyMap<number, HtmlTextAnchor> | undefined,
  selector?: string | null,
): LanguageLine[] {
  return text.split("\n").map((line) => {
    const position = start;
    start += line.length + 1;
    return {
      text: line,
      start: position,
      anchor:
        anchors?.get(position) ??
        (selector === undefined ? undefined : { selector, listSelector: null }),
    };
  });
}

function uamPairLines(
  pair: KeyValuePair,
  anchors: ReadonlyMap<number, HtmlTextAnchor> | undefined,
): LanguageLine[] {
  if (pair.valueOffset === undefined) return [{ text: pair.value, start: -1 }];
  return uamLanguageLines(pair.value, pair.valueOffset, anchors, pair.selector);
}

function uamLanguageBlocks(lines: LanguageLine[]): LanguageBlock[] {
  const blocks: LanguageBlock[] = [];
  let previousLine: LanguageLine | undefined;
  for (const line of lines) {
    const { anchor } = line;
    const previous = blocks.at(-1);
    const sameList =
      anchor?.listSelector &&
      anchor.listSelector === previous?.anchor?.listSelector;
    const sameLabeledBlock =
      anchor?.labeled &&
      previous?.anchor?.labeled &&
      anchor.selector &&
      anchor.selector === previous.anchor.selector;
    if (
      previous &&
      line.start === previous.start + previous.text.length + 1 &&
      (sameList || sameLabeledBlock)
    ) {
      previous.text += `\n${line.text}`;
      const newItem =
        sameList && anchor?.itemSelector !== previousLine?.anchor?.itemSelector;
      previous.valueText += (newItem ? ", " : " ") + line.text;
    } else {
      blocks.push({ ...line, valueText: line.text });
    }
    previousLine = line;
  }
  return blocks;
}

const UAM_LANGUAGE_ALTERNATIVE =
  /\s+(?:(?:y|and)\s*\/\s*)?(?:o|u|or)\s+|\/\s*(?:o|u|or)\s+/gi;
const UAM_QUOTED_LANGUAGE =
  /^(?:"([^"]+)"|«([^«»]+)»|“([^“”]+)”|'([^']+)'|‘([^‘’]+)’)\.?$/u;
const UAM_QUALIFIED_LANGUAGE = /^([^()]+?)\s+\(([^()]+)\)\.?$/u;
const UAM_GEOGRAPHIC_VARIETY =
  /^(?:norma europea|(?:(?:variedad|variante) )?(?:regional|geografica|insular|peninsular|septentrional|meridional|oriental|occidental))$/u;

function languageLabelKey(raw: string): string {
  const label = raw.normalize("NFC").toLowerCase();
  return label === "castellano" ? "español" : label;
}

function uamLanguageListKeys(value: string) {
  const labels = parseLanguagesList(value).map((part) =>
    part.normalize("NFC").toLowerCase(),
  );
  return {
    literal: JSON.stringify([...new Set(labels)].sort()),
    equivalent: JSON.stringify(
      [...new Set(labels.map(languageLabelKey))].sort(),
    ),
  };
}

function keepFirstUamLanguageValue(declarations: HtmlLanguageDeclaration[]) {
  const first = declarations.find(({ value }) => value);
  if (!first?.value) return declarations;
  const firstKeys = uamLanguageListKeys(first.value);
  return declarations.map((declaration) => {
    if (declaration === first || !declaration.value) return declaration;
    const keys = uamLanguageListKeys(declaration.value);
    // A synonym for the same set of teaching languages supports the first value.
    return keys.literal !== firstKeys.literal &&
      keys.equivalent === firstKeys.equivalent
      ? { ...declaration, value: null }
      : declaration;
  });
}

function unquoteUamLanguage(text: string): string {
  const quoted = UAM_QUOTED_LANGUAGE.exec(text);
  return (
    quoted
      ?.slice(1)
      .find((part) => part !== undefined)
      ?.trim() ?? text
  );
}

function uamLanguagePart(part: string): string | null {
  const value = unquoteUamLanguage(part);
  const qualified = UAM_QUALIFIED_LANGUAGE.exec(value);
  const name = qualified?.[1] ?? value;
  const plain = normalizeLookupKey(name);
  if (
    !/^\p{L}[\p{L}\p{M}'’ -]*[\p{L}\p{M}]\.?$/u.test(name) ||
    isConditionalOrUnstructuredLanguage(name, [name]) ||
    UAM_LANGUAGE_CONDITION.test(plain) ||
    UAM_UNAVAILABLE_LANGUAGE.test(plain) ||
    UAM_PROSE_START.test(plain) ||
    UAM_INDIVIDUAL_WORK_FORMAT.test(plain) ||
    isUamLanguageNote(plain)
  ) {
    return null;
  }
  // Sentence punctuation remains in the literal span, not the language key.
  if (!qualified) return name.replace(/\.$/u, "");

  const qualifier = normalizeLine(qualified[2] ?? "");
  if (languageLabelKey(qualifier) === languageLabelKey(name)) {
    return name;
  }
  return UAM_GEOGRAPHIC_VARIETY.test(normalizeLookupKey(qualifier))
    ? `${name} (${qualifier})`
    : null;
}

/** Keep the explicit label and the original citation, including any alias. */
function uamLanguageList(text: string): string | null {
  if (text.search(UAM_LANGUAGE_ALTERNATIVE) !== -1) return null;
  const value = text.replace(/\s+[&+]\s+|\s+e\s+/gi, ", ");
  const parts = parseLanguagesList(value);
  const normalized = parts.map(uamLanguagePart);
  if (!normalized.length || normalized.some((part) => part === null)) {
    return null;
  }
  return normalized.every((part, index) => part === parts[index])
    ? value
    : normalized.join(", ");
}

// A generic contact heading may cover names as well as a phone number.
// In this overlap only, require affirmative language evidence. The ordinary
// language parser remains open to other languages and spelling variants.
let languageTerms: ReadonlySet<string> | undefined;

function contactColumnLanguageTerms() {
  // Only for the privacy check, never to infer or translate a course value.
  // Resolve two-letter language names locally once, without accepting the
  // code itself as fallback. Keep common alternative labels as written.
  const terms = new Set(["castellano", "vasco", "valenciano", "holandes"]);
  const letters = "abcdefghijklmnopqrstuvwxyz";
  for (const locale of ["es", "en"]) {
    const names = new Intl.DisplayNames(locale, {
      type: "language",
      fallback: "none",
    });
    for (const a of letters) {
      for (const b of letters) {
        const label = names.of(a + b);
        if (label) terms.add(normalizeLookupKey(label));
      }
    }
  }
  return terms;
}

export function isMixedTeachingValue(text: string) {
  const clause = normalizeLookupKey(text)
    .replace(/\.$/u, "")
    .replace(/^(?:solo en|only in) /u, "")
    .replace(/,? (?:nivel|level) [abc][12]$/u, "");
  const parts = clause.split(/[,/;]| (?:y|e|and) /u).map((part) => part.trim());
  // A public term cannot vouch for a second word that may be a name.
  languageTerms ??= contactColumnLanguageTerms();
  const terms = languageTerms;
  return parts.every((part) => terms.has(part));
}

function uamLanguageValue(text: string): string | null {
  return UAM_TEACHING_STATEMENT.exec(text)?.[1] ?? uamLanguageList(text);
}

function hasUamInlineLanguageCondition(text: string): boolean {
  const statement = unquoteUamLanguage(text);
  for (const boundary of statement.matchAll(/[\s(,;:–—]+/gu)) {
    const suffix = statement.slice(boundary.index + boundary[0].length);
    const condition = UAM_CONDITION_START.exec(suffix);
    if (
      ((condition && /[\p{L}\p{N}]/u.test(suffix.slice(condition[0].length))) ||
        UAM_QUALIFIED_DELIVERY.test(suffix)) &&
      uamLanguageValue(statement.slice(0, boundary.index)) !== null
    ) {
      return true;
    }
  }
  return false;
}

function isUamLanguageNote(plain: string): boolean {
  // A second clause can qualify the teaching language even when the first
  // clause is only about materials, assessment or the written assignment.
  const clauses = plain.split(/[.;]\s+/u);
  const [first = "", next = ""] = clauses;
  const hasWorkHeading =
    (UAM_INDIVIDUAL_WORK_FORMAT.test(first) ||
      (UAM_LINKED_WORK_HEADING.test(first) &&
        !UAM_LANGUAGE_CONDITION.test(first) &&
        !UAM_INSTRUCTION.test(first))) &&
    UAM_WORK_ITEM.test(next) &&
    UAM_WORK_NOTE.test(next);
  return clauses.every(
    (part, i) =>
      (i === 0 && hasWorkHeading) ||
      (i > 0 && /^contacto\s*[:：]?\s*$/u.test(part)) ||
      isUamNoteClause(part),
  );
}

function isUamNoteClause(clause: string): boolean {
  const leading = clause.replace(UAM_OBSERVATION_LABEL, "");
  const work = UAM_WORK_NOTE.exec(leading);
  // Referring back to the existing language of a class does not specify
  // another one. Any actual teaching statement still takes precedence.
  const statement = work
    ? leading.replace(
        /\b(?:lengua|idioma) en (?:(?:la|el) )?que se imparte la asignatura\.?$/u,
        "",
      )
    : leading;
  if (UAM_TEACHING_ACTION.test(statement)) {
    // The availability predicate in this construction describes the materials.
    const materialLanguage = UAM_MATERIAL_AVAILABILITY_NOTE.exec(leading)?.[1];
    return (
      materialLanguage !== undefined &&
      !UAM_TEACHING_ACTION.test(materialLanguage) &&
      !UAM_LANGUAGE_CONDITION.test(materialLanguage)
    );
  }
  return (
    UAM_LANGUAGE_NOTE.test(leading) ||
    (UAM_MODAL_RESOURCE_NOTE.test(leading) &&
      !UAM_LANGUAGE_CONDITION.test(leading)) ||
    UAM_READING_NOTE.test(leading) ||
    (leading !== clause &&
      /\b(?:materiales?|recursos?|bibliografia)\b/u.test(leading) &&
      !UAM_INSTRUCTION.test(leading) &&
      !UAM_LANGUAGE_CONDITION.test(leading)) ||
    !!work ||
    (!UAM_DELIVERY_SCOPE.test(leading) &&
      !UAM_CONDITION_START.test(leading) &&
      UAM_LEVEL_NOTE.test(leading))
  );
}

function uamLanguageBeforeNote(text: string) {
  for (const boundary of text.matchAll(/[.,;]\s+|\s+\(/g)) {
    const prefix = text.slice(0, boundary.index).trimEnd();
    const sentence = boundary[0].startsWith(".")
      ? text.slice(0, boundary.index + 1)
      : prefix;
    const teaching = UAM_TEACHING_STATEMENT.exec(sentence)?.[1];
    const value = teaching ?? uamLanguageList(prefix);
    if (value) {
      const suffix = normalizeLookupKey(
        text.slice(boundary.index + boundary[0].length),
      );
      if (isUamLanguageNote(suffix))
        return { literal: teaching ? sentence : prefix, value };
    }
  }
  return null;
}

// A label can turn a value into a condition or a note. Read them together
// without synthesizing a combined quotation across separate DOM nodes.
function languageGroups(lines: LanguageLine[]) {
  const groups: LanguageBlock[][] = [];
  for (const block of uamLanguageBlocks(lines)) {
    const previous = groups.at(-1);
    const group = block.anchor?.labeledGroup;
    if (previous && group && previous[0]?.anchor?.labeledGroup === group)
      previous.push(block);
    else groups.push([block]);
  }
  return groups;
}

function classifyUamLanguageBlocks(
  section: StructuredSection,
  lines: LanguageLine[],
  isPlaceholder: (text: string) => boolean,
  scope?: "condition" | "note" | "subsection",
): HtmlLanguageDeclaration[] {
  const declarations: HtmlLanguageDeclaration[] = [];
  for (const group of languageGroups(lines)) {
    const block = group[0];
    if (!block) continue;
    const { anchor } = block;
    const valueText = group.map((part) => part.valueText).join(" ");
    const plain = normalizeLookupKey(valueText);
    if (!plain || UAM_LANGUAGE_LABEL.test(normalizePiiLabel(plain))) continue;
    const statement = plain.replace(UAM_OBSERVATION_LABEL, "");
    // A neighbouring row header may have been withheld for privacy. A
    // language followed by a level in the remaining cell is still evidence,
    // but does not establish an unconditional teaching language on its own.
    const levelWithLanguage =
      anchor?.labeled &&
      !anchor.labeledGroup &&
      UAM_LEVEL_NOTE.test(plain) &&
      uamLanguageBeforeNote(valueText) !== null;
    const note =
      (scope === "note" && !UAM_TEACHING_ACTION.test(plain)) ||
      (!anchor?.listSelector && !levelWithLanguage && isUamLanguageNote(plain));
    const alternatives = valueText.replace(UAM_LANGUAGE_ALTERNATIVE, ", ");
    const alternative =
      alternatives !== valueText && uamLanguageList(alternatives) !== null;
    const inlineCondition =
      scope !== "note" && hasUamInlineLanguageCondition(valueText);
    const conditional =
      scope === "condition" ||
      inlineCondition ||
      (!note &&
        (alternative ||
          statement
            .split(/[.;]\s+/u)
            .some((part) => UAM_DELIVERY_SCOPE.test(part)) ||
          UAM_CONDITION_START.test(statement) ||
          (UAM_INSTRUCTION.test(statement) &&
            UAM_LANGUAGE_CONDITION.test(statement)) ||
          (UAM_TEACHING_ACTION.test(statement) &&
            UAM_LEVEL_NOTE.test(statement))));
    const placeholder =
      !note &&
      (isPlaceholder(valueText) || UAM_UNAVAILABLE_LANGUAGE.test(plain));
    const explicit =
      !scope && !conditional && !placeholder && !anchor?.labeled
        ? uamLanguageValue(valueText)
        : null;
    const prefix =
      !explicit &&
      !inlineCondition &&
      !scope &&
      !anchor?.labeled &&
      !anchor?.listSelector
        ? uamLanguageBeforeNote(block.text)
        : null;
    const value = prefix?.value ?? (note ? null : explicit);
    const reason = value
      ? undefined
      : conditional
        ? "conditional_language"
        : placeholder
          ? "placeholder"
          : "unstructured_language";
    for (const { start, anchor: node, text: literal } of group) {
      const text = prefix?.literal ?? literal;
      declarations.push({
        text,
        value,
        reason,
        note: note && !value && !conditional,
        locator:
          start < 0
            ? null
            : {
                selector: node?.listSelector ?? node?.selector ?? null,
                section: section.heading,
                page: null,
                startOffset: start,
                endOffset: start + text.length,
              },
      });
    }
  }
  return declarations;
}

function uamScopedLanguageLines(
  section: StructuredSection,
  anchors: ReadonlyMap<number, HtmlTextAnchor> | undefined,
  pairs: KeyValuePair[],
): LanguageLine[] {
  const localPairs = pairs.filter(
    ({ valueOffset }) => valueOffset !== undefined && anchors?.has(valueOffset),
  );
  const body = uamLanguageLines(section.text, 0, anchors).filter(
    ({ anchor, start, text }) =>
      anchor &&
      !localPairs.some(
        ({ valueOffset = -1, value }) =>
          start < valueOffset + value.length &&
          start + text.length > valueOffset,
      ),
  );
  // Strip just the labeled span before grouping consecutive list items.
  return body
    .concat(localPairs.flatMap((pair) => uamPairLines(pair, anchors)))
    .sort((a, b) => a.start - b.start);
}

export const selectUamLanguageDeclarations: NonNullable<
  ConnectorExtractionProfile["selectHtmlLanguageDeclarations"]
> = (document, anchors, isPlaceholder) => {
  const numbered: HtmlLanguageDeclaration[] = [];
  const unnumbered: HtmlLanguageDeclaration[] = [];
  let hasNumberedDeclaration = false;
  // A definition term can be present without contributing any document text.
  for (const section of new Set([...document.sections, ...anchors.keys()])) {
    const heading = section.heading ?? "";
    const path = section.path.map(normalizeLookupKey);
    if (path.some((title) => UAM_OTHER_NUMBER.test(title))) continue;
    const languageIndex = path.findIndex((title) =>
      UAM_LANGUAGE_HEADING.test(title),
    );
    const outsideLanguage =
      languageIndex < 0 ? path : path.slice(0, languageIndex);
    if (outsideLanguage.some((title) => UAM_OTHER_SECTION.test(title)))
      continue;

    const sectionAnchors = anchors.get(section);
    const blocks = sectionAnchors?.blocks;
    const pairs = section.pairs.filter(({ label }) =>
      UAM_LANGUAGE_LABEL.test(label),
    );
    const numberedPairs = pairs.filter(({ label }) =>
      UAM_LANGUAGE_HEADING.test(label),
    );
    hasNumberedDeclaration ||=
      languageIndex >= 0 ||
      numberedPairs.length > 0 ||
      sectionAnchors?.hasSectionLabel ||
      section.lines.some((line) =>
        UAM_LANGUAGE_HEADING.test(normalizePiiLabel(line)),
      );

    if (languageIndex >= 0) {
      const lines = uamScopedLanguageLines(section, blocks, pairs);
      const subheadings = path
        .slice(languageIndex + 1)
        .map((title) => title.replace(/^\d+(?:\.\d+)*\.?\s+/u, ""));
      const scopes = subheadings.map((title) =>
        isUamLanguageNote(title)
          ? "note"
          : UAM_CONDITION_HEADING.test(title) || UAM_DELIVERY_SCOPE.test(title)
            ? "condition"
            : "subsection",
      );
      const scope =
        scopes.findLast((role) => role !== "subsection") ?? scopes.at(-1);
      if (
        heading &&
        scopes.at(-1) === "condition" &&
        sectionAnchors?.withinSection
      ) {
        numbered.push({
          text: heading,
          value: null,
          reason: "conditional_language",
          locator: {
            selector: section.selector,
            section: null,
            page: null,
            startOffset: 0,
            endOffset: heading.length,
          },
        });
      }
      numbered.push(
        ...classifyUamLanguageBlocks(section, lines, isPlaceholder, scope),
      );
      continue;
    }

    const inIdentification =
      !heading ||
      UAM_IDENTIFICATION_HEADING.test(normalizeLookupKey(heading)) ||
      /^[A-Za-z0-9]*\d[A-Za-z0-9]*\s*[-–—]\s+\S/.test(heading);
    for (const pair of inIdentification ? pairs : numberedPairs) {
      const declarations = UAM_LANGUAGE_HEADING.test(pair.label)
        ? numbered
        : unnumbered;
      declarations.push(
        ...classifyUamLanguageBlocks(
          section,
          uamPairLines(pair, blocks),
          isPlaceholder,
        ),
      );
    }
  }
  const selected = hasNumberedDeclaration ? numbered : unnumbered;
  const declarations = selected.filter(({ note }) => !note);
  return keepFirstUamLanguageValue(
    declarations.length ? declarations : selected,
  );
};
