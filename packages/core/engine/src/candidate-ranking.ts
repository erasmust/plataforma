import glossary from "./academic-glossary.json" with { type: "json" };
import type { AnalysisEditionInput } from "./analysis-types.ts";

/**
 * Hybrid multilingual candidate ranking for the base layer (I2-05a, AR-17).
 *
 * Pure, deterministic and provider-agnostic: no network, no clock, no
 * randomness and no personal data. It combines a corpus-aware BM25 score with
 * character 4-grams and multilingual concepts, and blends in an optional
 * embedding cosine similarity when precomputed vectors exist for both sides of
 * a pair. Without vectors it falls back to the lexical score alone, so the base
 * layer always works with AI turned off.
 *
 * Scores express syllabus resemblance only; they never state an academic
 * outcome (the university decides).
 */

/** Weight of the embedding similarity in the hybrid blend. */
export const DEFAULT_HYBRID_VECTOR_WEIGHT = 0.7;
/** Weight of the lexical similarity in the hybrid blend. */
export const DEFAULT_HYBRID_LEXICAL_WEIGHT = 0.3;

/** Share of BM25 term matching inside the lexical score. */
export const LEXICAL_BM25_WEIGHT = 0.4;
/** Share of character 4-gram (cognate) matching inside the lexical score. */
export const LEXICAL_NGRAM_WEIGHT = 0.6;

// A translated title may have no letters in common. Give concepts the
// majority when they improve the match, retaining surface evidence for
// distinctions outside the glossary.
const CONCEPT_WEIGHT = 0.7;
/** Share kept by a general concept ("calculus") when one guide names a more
 * specific one ("vector calculus") that the other does not share. */
const GENERAL_CONCEPT_CREDIT = 0.1;
/** Share kept by a one-word concept whose title may use the word in another
 * sense ("payroll calculus"). */
const QUALIFIED_CONCEPT_CREDIT = 0.05;
const BM25_K1 = 1.2;
const BM25_B = 0.75;
const BM25_K3 = 1.2;
/** Title tokens count this many times in the searchable text. */
const TITLE_REPEAT = 3;
const MIN_TOKEN_LENGTH = 3;
const STEM_LENGTH = 5;
const NGRAM_SIZE = 4;
const SCORE_SCALE = 1_000_000;

/**
 * Function words in the catalogue languages (es, en, de, it, fr, pt, ca).
 * Language data only: nothing here describes any institution.
 */
const STOPWORDS: ReadonlySet<string> = new Set([
  // es / ca / pt
  "con",
  "como",
  "del",
  "las",
  "los",
  "para",
  "por",
  "que",
  "una",
  "uno",
  "unos",
  "unas",
  "sus",
  "sobre",
  "entre",
  "sin",
  "les",
  "dels",
  "amb",
  "per",
  "das",
  "dos",
  "nas",
  "nos",
  "com",
  "uma",
  "pelo",
  "pela",
  // en
  "and",
  "the",
  "for",
  "with",
  "from",
  "into",
  "its",
  "their",
  "this",
  "that",
  "are",
  "about",
  // de
  "und",
  "der",
  "die",
  "den",
  "dem",
  "des",
  "ein",
  "eine",
  "einer",
  "eines",
  "mit",
  "fur",
  "von",
  "zum",
  "zur",
  "auf",
  "aus",
  "bei",
  "oder",
  // it
  "della",
  "delle",
  "degli",
  "dei",
  "dello",
  "nel",
  "nella",
  "nelle",
  "gli",
  "alla",
  "alle",
  "agli",
  "sul",
  "sulla",
  // fr
  "aux",
  "dans",
  "par",
  "pour",
  "sur",
  "une",
  "est",
  "ces",
  "leur",
  "leurs",
  // Syllabus boilerplate. Match concepts first, including internal stopwords.
  ...[
    "asignatura curso guía docente temario objetivos objetivo presenta ofrece proporciona contenidos contenido competencias resultados aprendizaje evaluación metodología bibliografía alumnado estudiante estudiantes introducción",
    "course courses syllabus module objectives objective aims outcomes learning assessment evaluation grading students student introduction gives give overview provides provide introduces will able",
    "insegnamento corso obiettivi contenuti apprendimento valutazione introduzione studenti studente fornisce",
    "cours objectifs contenus apprentissage évaluation introduction étudiants étudiant donne présente offre",
    "Lehrveranstaltung Kurs Modul Lernziele Inhalte Bewertung Prüfung Einführung Studierende gibt",
    "disciplina curso objetivos conteúdos aprendizagem avaliação introdução estudantes oferece",
    "assignatura objectius continguts aprenentatge avaluació introducció",
  ].flatMap((words) => normalizeAcademicText(words).split(" ")),
]);

function wordSet(...lines: string[]): ReadonlySet<string> {
  return new Set(
    lines.flatMap((line) => normalizeAcademicText(line).split(" ")),
  );
}

/** Words for level, format and the plain study of a subject. They do not
 * change the subject of a title. */
const LEVEL_WORDS = wordSet(
  "fundamentos principios elementos bases nociones conceptos básico básica básicos básicas general generales elemental intermedio intermedia avanzado avanzada avanzados avanzadas superior aplicado aplicada aplicados aplicadas moderno moderna ampliación complementos profundización tópicos temas teoría métodos técnicas prácticas práctica laboratorio seminario taller sistemas",
  "fundamentals foundations principles elements basics basic concepts general elementary introductory intermediate advanced higher applied modern further topics theory methods techniques practice practical laboratory lab seminar workshop systems",
  "fondamenti principi elementi base generale elementare intermedio avanzato avanzata applicato applicata moderno moderna complementi approfondimenti temi teoria metodi tecniche pratica laboratorio seminario sistemi",
  "fondements principes éléments notions générale général élémentaire intermédiaire avancé avancée avancés avancées appliqué appliquée appliqués appliquées moderne compléments approfondissement thèmes théorie méthodes techniques pratique pratiques travaux laboratoire séminaire atelier systèmes",
  "Grundlagen Grundzüge Grundbegriffe Prinzipien Elemente allgemeine allgemeinen elementare fortgeschrittene höhere höheren angewandte angewandten moderne Theorie Methoden Techniken Praxis Praktikum Übung Übungen Vorlesung Seminar Labor Systeme",
  "análisis diseño estudio analysis design study analisi progettazione studio analyse conception étude Entwurf análise projeto estudo",
  "noções princípios geral intermediário avançado avançada avançados avançadas aplicado aplicada tópicos teoria técnicas prática laboratório seminário oficina",
);

/** Syllabus boilerplate that is also the noun of a subject name. */
const LEARNING_WORDS = wordSet(
  "aprendizaje apprendimento apprentissage aprendizagem",
);

/** Function words that the lexical score still counts. */
const DETERMINERS = wordSet(
  "esta este dell all nell sull dall dallo dalla dalle dagli allo nello negli sullo sulle sugli cet cette",
);

/** Conjunctions, and prepositions that open the scope of a subject instead of
 * qualifying it ("physics for biologists" is still physics). */
const CONJUNCTIONS = wordSet("y e i o u and or ed et ou und oder");
const SCOPE_WORDS = wordSet(
  "para con en for with in using per con in pour avec dans en für mit in im com em",
);

/**
 * Everyday or foreign senses of words that name a concept. They only hide the
 * concepts they contain or overlap. Language data only.
 */
const OTHER_SENSES: readonly string[] = [
  // es
  "hoja de cálculo",
  "hojas de cálculo",
  "persona física",
  "personas físicas",
  "actividad física",
  "educación física",
  "condición física",
  "química física",
  "firma electrónica",
  "administración electrónica",
  "desde la óptica",
  "bajo la óptica",
  "señales de tráfico",
  "señal de tráfico",
  "un análisis real",
  "un análisis complejo",
  "un análisis funcional",
  "análisis real de la",
  "análisis real del",
  "análisis complejo de la",
  "análisis complejo del",
  "análisis funcional de la",
  "análisis funcional del",
  // en
  "a real analysis",
  "a complex analysis",
  "a functional analysis",
  "traffic signals",
  "traffic signal",
  // it
  "persona fisica",
  "persone fisiche",
  "attività fisica",
  "educazione fisica",
  "chimica fisica",
  "firma elettronica",
  "posta elettronica",
  "nell'ottica",
  "un'analisi reale",
  "un'analisi complessa",
  "un'analisi funzionale",
  "analisi funzionale del",
  "analisi funzionale della",
  // fr
  "personne physique",
  "personnes physiques",
  "activité physique",
  "éducation physique",
  "chimie physique",
  "courrier électronique",
  "signature électronique",
  "dans l'optique",
  "dans une optique",
  "une analyse réelle",
  "une analyse complexe",
  "une analyse fonctionnelle",
  "analyse fonctionnelle de la",
  "analyse fonctionnelle du",
  // pt
  "pessoa física",
  "pessoas físicas",
  "atividade física",
  "educação física",
  "correio eletrônico",
  "assinatura eletrônica",
  "na óptica do",
  "na óptica da",
  "uma análise real",
  "uma análise complexa",
  "uma análise funcional",
  "análise funcional da",
  "análise funcional do",
];

export type CandidateRankingMode = "hybrid" | "lexical_only";

export type RankedCandidateScore = {
  editionId: string;
  bestOriginEditionId: string | null;
  lexicalScore: number;
  vectorScore: number | null;
  hybridScore: number;
  mode: CandidateRankingMode;
};

export type RankedCandidateScoreWithPairs = RankedCandidateScore & {
  /**
   * Per-origin pair scores computed against the full destination catalogue
   * before any top-K truncation (D30, #338).
   */
  readonly pairScoresByOriginEditionId: ReadonlyMap<string, PairHybridScore>;
};

export type RankCandidateEditionsInput = {
  originEditions: readonly AnalysisEditionInput[];
  destinationEditions: readonly AnalysisEditionInput[];
  vectorsByEditionId?: ReadonlyMap<string, readonly number[]>;
  vectorWeight?: number;
  lexicalWeight?: number;
};

/** Score of a single `(origin, destination)` pair. */
export type PairHybridScore = {
  lexicalScore: number;
  vectorScore: number | null;
  hybridScore: number;
  mode: CandidateRankingMode;
};

export type ComputePairHybridScoreInput = {
  origin: AnalysisEditionInput;
  destination: AnalysisEditionInput;
  /**
   * Corpus statistics of the destination catalogue. When omitted, every term
   * weighs the same (no IDF), as in `computeMultilingualLexicalSimilarity`.
   */
  corpus?: CandidateRankingCorpus;
  vectorsByEditionId?: ReadonlyMap<string, readonly number[]>;
  vectorWeight?: number;
  lexicalWeight?: number;
};

/** Why a concept counts little unless the other guide shares the context. */
type Doubt = {
  /** More specific concepts that contain this one ("vector calculus"). */
  readonly within: Set<string>;
  /** Folded words that qualify it in the title ("payroll calculus"). */
  readonly beside: Set<string>;
};

type AnalyzedText = {
  /** Folded stem → weighted term frequency. */
  readonly terms: ReadonlyMap<string, number>;
  /** Character 4-gram → weighted frequency. */
  readonly grams: ReadonlyMap<string, number>;
  /** Concept id → strongest field, counted once even across translations. */
  readonly concepts: ReadonlyMap<string, number>;
  /** Concepts whose use here may not name that subject. */
  readonly doubts: ReadonlyMap<string, Doubt>;
  /** Folded words of the title, to look for a shared qualifier. */
  readonly titleWords: readonly string[];
  /** Weighted number of terms (BM25 document length). */
  readonly length: number;
};

/**
 * Immutable statistics of a destination catalogue (IDF and average length).
 * Build it once per ranking with `createCandidateRankingCorpus`.
 */
export type CandidateRankingCorpus = {
  readonly documentCount: number;
  readonly averageLength: number;
  readonly termDocumentFrequency: ReadonlyMap<string, number>;
  readonly conceptDocumentFrequency: ReadonlyMap<string, number>;
  readonly gramDocumentFrequency: ReadonlyMap<string, number>;
  /** IDF for each possible document frequency, from 0 to `documentCount`. */
  readonly inverseFrequencies: readonly number[];
};

function roundScore(value: number): number {
  return Math.round(value * SCORE_SCALE) / SCORE_SCALE;
}

function clampUnit(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  if (value >= 1) return 1;
  return value;
}

/** NFD + diacritics removed + lowercase. */
export function normalizeAcademicText(text: string): string {
  return text
    .normalize("NFD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase();
}

/**
 * Orthographic folding that brings common cross-lingual spellings together
 * (systems/sistemas, theory/teoria, physics/fisica, informatik/informatica,
 * programming/programacion). Applied symmetrically to both sides.
 */
function foldToken(token: string): string {
  if (!/[pt]h|[yk]|(.)\1/.test(token)) return token;
  return token
    .replace(/ph/g, "f")
    .replace(/th/g, "t")
    .replace(/y/g, "i")
    .replace(/k/g, "c")
    .replace(/(.)\1+/g, "$1");
}

// A list with one subject per line has no punctuation. Split it only before
// words that would otherwise read as adjectives, since lines also wrap inside
// an expression ("distribución\nnormal").
const PHRASE_BREAKS =
  /[.,;:!?|•●▪◦‣]+|\n(?=\P{L}{0,8}\p{Lu}\p{L}*(?:ica|ique)s?(?!\p{L}))/u;
const TITLE_BREAKS = /[.,;:!?|()[\]/&+–—]+|\s-\s/;

type PhraseNode = {
  next: Map<string, PhraseNode>;
  id?: string;
};

function wordsOf(text: string): string[] {
  return (
    normalizeAcademicText(text)
      .replaceAll("ß", "ss")
      .match(/[a-z0-9]+/g) ?? []
  );
}

const OTHER_SENSE = "";
let longestPhrase = 0;

function addPhrase(root: PhraseNode, form: string, id: string): void {
  let node = root;
  const words = wordsOf(form);
  longestPhrase = Math.max(longestPhrase, words.length);
  for (const word of words) {
    let child = node.next.get(word);
    if (!child) {
      child = { next: new Map() };
      node.next.set(word, child);
    }
    node = child;
  }
  node.id = id;
}

/** "künstliche Intelligenz" also as "der künstlichen Intelligenz". German
 * nouns take a capital, so a lowercase first word is the adjective. */
function germanCases(form: string): string[] {
  const [, stem, noun] = /^(\p{Ll}+?)e[rs]?( .+)$/u.exec(form) ?? [];
  if (!stem || !noun) return [form];
  return ["e", "en", "er", "es", "em"].map((ending) => stem + ending + noun);
}

// Compile once. Look up whole words before stemming, folding or dropping
// prepositions.
function indexGlossary(): PhraseNode {
  const root: PhraseNode = { next: new Map() };
  for (const [id, translations] of Object.entries(glossary)) {
    for (const [language, variants] of Object.entries(translations)) {
      const forms = [variants].flat();
      for (const form of language === "de" ? forms.flatMap(germanCases) : forms)
        addPhrase(root, form, id);
    }
  }
  for (const form of OTHER_SENSES) addPhrase(root, form, OTHER_SENSE);
  return root;
}

const phrases = indexGlossary();

/** Subjects named with one word. That word often has other uses, unlike a
 * whole expression or a German compound. */
const oneWordSubjects: ReadonlySet<string> = new Set(
  Object.entries(glossary)
    .filter(([, { es, en }]) =>
      [es, en].every((forms) =>
        [forms].flat().some((form) => wordsOf(form).length === 1),
      ),
    )
    .map(([id]) => id),
);

type Match = { id: string; start: number; end: number };

/** Inclusive word spans of every expression, also nested and overlapping. */
function matchPhrases(words: readonly string[]): Match[] {
  const matches: Match[] = [];
  for (let start = 0; start < words.length; start++) {
    let node = phrases;
    for (let end = start; end < words.length; end++) {
      const next = node.next.get(words[end] ?? "");
      if (!next) break;
      node = next;
      if (node.id !== undefined) matches.push({ id: node.id, start, end });
    }
  }
  return matches;
}

function isContentWord(word: string | undefined): word is string {
  return (
    word !== undefined &&
    word.length >= MIN_TOKEN_LENGTH &&
    !/\d|^[ivx]+$/.test(word) &&
    !STOPWORDS.has(word) &&
    !DETERMINERS.has(word) &&
    !SCOPE_WORDS.has(word) &&
    !LEVEL_WORDS.has(word)
  );
}

/** In Romance languages "física" or "statistique" right after a noun is an
 * adjective ("mecánica estadística") and does not name the subject. */
function isAdjective(words: readonly string[], match: Match): boolean {
  const previous = words[match.start - 1];
  return (
    match.start === match.end &&
    /(?:ica|ique)s?$/.test(words[match.start] ?? "") &&
    (isContentWord(previous) || LEARNING_WORDS.has(previous ?? ""))
  );
}

/** Whether `other` gives `match` a narrower reading: it contains it, or takes
 * its last words as in "analysis of [data structures]". */
function narrows(
  words: readonly string[],
  other: Match,
  match: Match,
): boolean {
  if (other.end < match.end || other.start > match.end) return false;
  if (other.start <= match.start) {
    return other.start < match.start || other.end > match.end;
  }
  return (
    other.end > match.end &&
    !words
      .slice(other.start, other.end + 1)
      .some((word) => CONJUNCTIONS.has(word))
  );
}

type Mention = Match & { within: string[] };

/** Concepts used in their academic sense, with the expressions around them. */
function readMentions(words: readonly string[]): {
  mentions: Mention[];
  misused: string[];
} {
  const matches = matchPhrases(words);
  const mentions: Mention[] = [];
  const misused: string[] = [];
  // Matches come sorted by start, so only the neighbours can overlap.
  let from = 0;
  for (const match of matches) {
    while ((matches[from]?.start ?? 0) < match.start - longestPhrase) from++;
    if (match.id === OTHER_SENSE) continue;
    const within: string[] = [];
    for (let i = from; i < matches.length; i++) {
      const other = matches[i];
      if (!other || other.start > match.end) break;
      if (other.id !== match.id && narrows(words, other, match)) {
        within.push(other.id);
      }
    }
    if (within.includes(OTHER_SENSE) || isAdjective(words, match)) {
      misused.push(match.id);
    } else {
      mentions.push({ ...match, within });
    }
  }
  return { mentions, misused };
}

/**
 * General concepts inside each specific one in any language, so that
 * "Algorithmenanalyse" holds the same concepts as "análisis de algoritmos".
 * The value tells whether the specific concept narrows the general one: vector
 * calculus is a part of calculus, while algorithm analysis is still about
 * algorithms. One-word subjects are general themselves.
 */
const generalConcepts: ReadonlyMap<
  string,
  ReadonlyMap<string, boolean>
> = new Map(
  Object.entries(glossary).map(([id, translations]) => {
    const inside = new Map<string, boolean>();
    if (oneWordSubjects.has(id)) return [id, inside];
    for (const form of Object.values(translations).flat()) {
      const words = wordsOf(form);
      for (const mention of readMentions(words).mentions) {
        if (!mention.within.includes(id)) continue;
        const isNarrower = words.some(
          (word, i) =>
            (i < mention.start || i > mention.end) && isContentWord(word),
        );
        inside.set(mention.id, isNarrower && inside.get(mention.id) !== false);
      }
    }
    return [id, inside];
  }),
);

/**
 * Words that qualify a one-word subject in a title: those of its segment and,
 * after a conjunction, a second noun that brings its own complement, since it
 * applies to both ("signals and signs on the road").
 */
function qualifiersOf(
  words: readonly string[],
  mention: Mention,
  mentions: readonly Mention[],
): string[] {
  if (mention.start !== mention.end || !oneWordSubjects.has(mention.id)) {
    return [];
  }
  const ends = (word: string | undefined) =>
    word === undefined || CONJUNCTIONS.has(word) || SCOPE_WORDS.has(word);
  let { start, end } = mention;
  while (!ends(words[start - 1])) start--;
  while (!ends(words[end + 1])) end++;
  const qualifiers = words
    .slice(start, end + 1)
    .filter((word, i) => start + i !== mention.start && isContentWord(word));
  if (CONJUNCTIONS.has(words[end + 1] ?? "")) {
    const isFree = (word: string, i: number) =>
      i > end &&
      isContentWord(word) &&
      !mentions.some((other) => i >= other.start && i <= other.end);
    const first = words.findIndex(isFree);
    const last = words.findLastIndex(isFree);
    const hasComplement = words
      .slice(first, last)
      .some((word) => !isContentWord(word));
    if (first >= 0 && hasComplement) {
      qualifiers.push(...words.filter(isFree));
    }
  }
  return qualifiers.map(foldToken);
}

/** One sense per guide: the title decides how to read a concept, and the body
 * only adds those the title does not use. */
function collectConcepts(
  title: string,
  bodyPhrases: readonly (readonly string[])[],
) {
  const concepts = new Map<string, number>();
  const doubts = new Map<string, Doubt>();
  const excluded = new Set<string>();

  function addPhrases(
    lines: readonly (readonly string[])[],
    isTitle: boolean,
  ): void {
    /** `null` once the concept appears on its own. */
    const found = new Map<string, Doubt | null>();
    function add(
      id: string,
      within: readonly string[],
      beside: readonly string[] = [],
    ): void {
      const known = found.get(id);
      if (known === null) return;
      if (within.length + beside.length === 0) {
        found.set(id, null);
      } else {
        found.set(id, {
          within: new Set([...(known?.within ?? []), ...within]),
          beside: new Set([...(known?.beside ?? []), ...beside]),
        });
      }
    }
    for (const words of lines) {
      const { mentions, misused } = readMentions(words);
      if (isTitle) for (const id of misused) excluded.add(id);
      for (const mention of mentions) {
        // "Differential and integral calculus" is just another name of calculus.
        if (mention.within.some((id) => oneWordSubjects.has(id))) continue;
        const within = mention.within.filter(
          (id) => generalConcepts.get(id)?.get(mention.id) !== false,
        );
        const beside =
          isTitle && within.length === 0
            ? qualifiersOf(words, mention, mentions)
            : [];
        add(mention.id, within, beside);
        for (const [id, isNarrower] of generalConcepts.get(mention.id) ?? []) {
          add(id, isNarrower ? [mention.id] : []);
        }
      }
    }
    for (const [id, doubt] of found) {
      if (concepts.has(id) || (!isTitle && excluded.has(id))) continue;
      concepts.set(id, isTitle ? TITLE_REPEAT : 1);
      if (doubt) doubts.set(id, doubt);
    }
  }
  addPhrases(title.split(TITLE_BREAKS).map(wordsOf), true);
  addPhrases(bodyPhrases, false);
  return { concepts, doubts };
}

function stemToken(token: string): string {
  const singular =
    token.length > MIN_TOKEN_LENGTH && token.endsWith("s")
      ? token.slice(0, -1)
      : token;
  return singular.slice(0, STEM_LENGTH);
}

function addCount(map: Map<string, number>, key: string, count: number): void {
  map.set(key, (map.get(key) ?? 0) + count);
}

function gramsOf(token: string): string[] {
  const padded = `_${token}_`;
  const grams: string[] = [];
  for (let i = 0; i + NGRAM_SIZE <= padded.length; i += 1) {
    grams.push(padded.slice(i, i + NGRAM_SIZE));
  }
  return grams;
}

type TokenParts = { stem: string; grams: string[] };
/** Guides repeat most of their words, so one ranking splits each word once. */
type TokenCache = Map<string, TokenParts>;

function splitToken(token: string, cache: TokenCache): TokenParts {
  let parts = cache.get(token);
  if (!parts) {
    parts = { stem: stemToken(token), grams: gramsOf(token) };
    cache.set(token, parts);
  }
  return parts;
}

function addTokens(
  cache: TokenCache,
  tokens: readonly string[],
  weight: number,
  terms: Map<string, number>,
  grams: Map<string, number>,
): number {
  for (const token of tokens) {
    const parts = splitToken(token, cache);
    addCount(terms, parts.stem, weight);
    for (const gram of parts.grams) addCount(grams, gram, weight);
  }
  return tokens.length * weight;
}

function analyzeText(
  cache: TokenCache,
  title: string,
  ...fields: string[]
): AnalyzedText {
  const terms = new Map<string, number>();
  const grams = new Map<string, number>();
  const bodyPhrases: string[][] = [];
  function addField(text: string, weight: number): number {
    const tokens: string[] = [];
    let first: string | undefined;
    for (const phrase of text.split(PHRASE_BREAKS)) {
      const words = wordsOf(phrase);
      if (weight === 1) bodyPhrases.push(words);
      first ??= words[0];
      for (const word of words) {
        if (word.length >= MIN_TOKEN_LENGTH && !STOPWORDS.has(word))
          tokens.push(foldToken(word));
      }
    }
    // Introductory level can qualify a named subject in a title. In running
    // text ("the course gives an introduction") it carries no evidence.
    if (
      weight === TITLE_REPEAT &&
      tokens.length > 0 &&
      (first === "introduccion" || first === "introduction")
    ) {
      tokens.push(first);
    }
    return addTokens(cache, tokens, weight, terms, grams);
  }
  let length = addField(title, TITLE_REPEAT);
  for (const field of fields) length += addField(field, 1);
  return {
    terms,
    grams,
    ...collectConcepts(title, bodyPhrases),
    titleWords: wordsOf(title).filter(isContentWord).map(foldToken),
    length,
  };
}

function analyzeEdition(
  edition: AnalysisEditionInput,
  cache: TokenCache = new Map(),
): AnalyzedText {
  return analyzeText(
    cache,
    edition.title,
    edition.contents ?? "",
    edition.learningOutcomes ?? "",
  );
}

/** Rarity of a key, looked up by its number of documents. */
function inverseDocumentFrequency(
  corpus: CandidateRankingCorpus | null,
  field: "term" | "gram" | "concept",
): (key: string) => number {
  if (!corpus || corpus.documentCount === 0) return () => 1;
  const frequencies = corpus[`${field}DocumentFrequency`];
  const weights = corpus.inverseFrequencies;
  return (key) => weights[frequencies.get(key) ?? 0] ?? 0;
}

function buildCorpusFromAnalyzed(
  documents: readonly AnalyzedText[],
): CandidateRankingCorpus {
  const termDocumentFrequency = new Map<string, number>();
  const conceptDocumentFrequency = new Map<string, number>();
  const gramDocumentFrequency = new Map<string, number>();
  let totalLength = 0;
  for (const document of documents) {
    totalLength += document.length;
    for (const term of document.terms.keys()) {
      addCount(termDocumentFrequency, term, 1);
    }
    for (const id of document.concepts.keys()) {
      addCount(conceptDocumentFrequency, id, 1);
    }
    for (const gram of document.grams.keys()) {
      addCount(gramDocumentFrequency, gram, 1);
    }
  }
  const n = documents.length;
  return {
    documentCount: n,
    inverseFrequencies: Array.from({ length: n + 1 }, (_, df) =>
      Math.log(1 + (n - df + 0.5) / (df + 0.5)),
    ),
    averageLength: documents.length > 0 ? totalLength / documents.length : 0,
    termDocumentFrequency,
    conceptDocumentFrequency,
    gramDocumentFrequency,
  };
}

/** Builds IDF and length statistics over the destination catalogue. */
export function createCandidateRankingCorpus(
  destinationEditions: readonly AnalysisEditionInput[],
): CandidateRankingCorpus {
  const cache: TokenCache = new Map();
  return buildCorpusFromAnalyzed(
    destinationEditions.map((edition) => analyzeEdition(edition, cache)),
  );
}

type WeightedBag = {
  readonly weights: ReadonlyMap<string, number>;
  readonly total: number;
};

type WeightedText = {
  readonly length: number;
  readonly terms: ReadonlyMap<string, number>;
  readonly query: WeightedBag;
  readonly grams: ReadonlyMap<string, number>;
  readonly gramNormSquared: number;
  readonly concepts: WeightedBag;
  readonly titleConcepts: WeightedBag;
  readonly doubts: ReadonlyMap<string, Doubt>;
  readonly titleWords: readonly string[];
};

/** All IDF lookups depend only on the guide and the eligible catalogue.
 * Keep the unrounded weights for reuse across all its pairs. */
function weightText(
  text: AnalyzedText,
  corpus: CandidateRankingCorpus | null,
): WeightedText {
  const termIdf = inverseDocumentFrequency(corpus, "term");
  const gramIdf = inverseDocumentFrequency(corpus, "gram");
  const conceptIdf = inverseDocumentFrequency(corpus, "concept");
  const query = new Map<string, number>();
  let queryTotal = 0;
  for (const [term, frequency] of text.terms) {
    const weight =
      ((frequency * (BM25_K3 + 1)) / (frequency + BM25_K3)) * termIdf(term);
    query.set(term, weight);
    queryTotal += weight;
  }

  const grams = new Map<string, number>();
  let gramNormSquared = 0;
  for (const [gram, frequency] of text.grams) {
    const weight =
      gramIdf(gram) * (frequency === 1 ? 1 : 1 + Math.log(frequency));
    grams.set(gram, weight);
    gramNormSquared += weight * weight;
  }

  const concepts = new Map<string, number>();
  const titles = new Map<string, number>();
  let conceptTotal = 0;
  let titleTotal = 0;
  for (const [id, fieldWeight] of text.concepts) {
    const idf = conceptIdf(id);
    concepts.set(id, idf * fieldWeight);
    conceptTotal += idf * fieldWeight;
    if (fieldWeight === TITLE_REPEAT) {
      // Dampen IDF in short titles so an unseen qualifier does not
      // overwhelm the subject shared with a more general title.
      titles.set(id, Math.sqrt(idf));
      titleTotal += Math.sqrt(idf);
    }
  }
  return {
    length: text.length,
    terms: text.terms,
    query: { weights: query, total: queryTotal },
    grams,
    gramNormSquared,
    concepts: { weights: concepts, total: conceptTotal },
    titleConcepts: { weights: titles, total: titleTotal },
    doubts: text.doubts,
    titleWords: text.titleWords,
  };
}

/** IDF-weighted share of query terms found, each term saturated at 1. */
function directionalBm25(
  query: WeightedBag,
  document: WeightedText,
  averageLength: number,
): number {
  const lengthRatio = averageLength > 0 ? document.length / averageLength : 1;
  const lengthNorm = BM25_K1 * (1 - BM25_B + BM25_B * lengthRatio);
  let matched = 0;
  for (const [term, weight] of query.weights) {
    const tf = document.terms.get(term) ?? 0;
    if (tf > 0) {
      matched += weight * Math.min(1, (tf * (BM25_K1 + 1)) / (tf + lengthNorm));
    }
  }
  return query.total > 0 ? matched / query.total : 0;
}

/** Index the smaller origin set once. For each destination gram visit only
 * the origins containing it. Sum in destination order for both APIs. */
function indexOriginGrams(origins: readonly WeightedText[]) {
  const index = new Map<string, { position: number; weight: number }[]>();
  for (const [position, origin] of origins.entries()) {
    for (const [gram, weight] of origin.grams) {
      const entries = index.get(gram);
      if (entries) entries.push({ position, weight });
      else index.set(gram, [{ position, weight }]);
    }
  }
  return (destination: WeightedText) => {
    const dots = new Float64Array(origins.length);
    for (const [gram, weight] of destination.grams) {
      const entries = index.get(gram);
      if (!entries) continue;
      for (const entry of entries) {
        dots[entry.position] =
          (dots[entry.position] ?? 0) + weight * entry.weight;
      }
    }
    return dots;
  };
}

function gramDot(left: WeightedText, right: WeightedText): number {
  let dot = 0;
  for (const [gram, weight] of right.grams) {
    const other = left.grams.get(gram);
    if (other !== undefined) dot += weight * other;
  }
  return dot;
}

/** Same stem or a close cognate ("nacional" and "national"). */
function areCognates(left: string, right: string): boolean {
  if (stemToken(left) === stemToken(right)) return true;
  const [a, b] = [new Set(gramsOf(left)), new Set(gramsOf(right))];
  let shared = 0;
  for (const gram of a) if (b.has(gram)) shared += 1;
  return shared / (a.size + b.size) >= 0.15;
}

/** Full credit when the other guide confirms how `text` uses the concept. */
function conceptCredit(
  id: string,
  text: WeightedText,
  other: WeightedText,
): number {
  const doubt = text.doubts.get(id);
  if (!doubt) return 1;
  const { within, beside } = doubt;
  if (
    beside.size > 0 &&
    ![...beside].some((word) =>
      other.titleWords.some((title) => areCognates(word, title)),
    )
  ) {
    return QUALIFIED_CONCEPT_CREDIT;
  }
  return within.size === 0 ||
    [...within].some((specific) => other.concepts.weights.has(specific))
    ? 1
    : GENERAL_CONCEPT_CREDIT;
}

function conceptDice(
  left: WeightedText,
  right: WeightedText,
  field: "concepts" | "titleConcepts",
): number {
  const total = left[field].total + right[field].total;
  if (total === 0) return 0;
  let shared = 0;
  for (const [id, weight] of left[field].weights) {
    const other = right[field].weights.get(id);
    if (other === undefined) continue;
    shared +=
      Math.min(weight, other) *
      conceptCredit(id, left, right) *
      conceptCredit(id, right, left);
  }
  return (2 * shared) / total;
}

function lexicalSimilarity(
  left: WeightedText,
  right: WeightedText,
  corpus: CandidateRankingCorpus | null,
  dot = gramDot(left, right),
): number {
  if (left.length === 0 || right.length === 0) return 0;
  const averageLength =
    corpus && corpus.averageLength > 0
      ? corpus.averageLength
      : (left.length + right.length) / 2;
  const bm25 =
    (directionalBm25(left.query, right, averageLength) +
      directionalBm25(right.query, left, averageLength)) /
    2;
  const norm = Math.sqrt(left.gramNormSquared * right.gramNormSquared);
  const ngram = norm > 0 ? dot / norm : 0;
  const surface = LEXICAL_BM25_WEIGHT * bm25 + LEXICAL_NGRAM_WEIGHT * ngram;
  // Allow different translation lengths and title repetition. Beyond
  // a fourfold difference, also discount disproportionately long
  // documents, even when their extra terms are absent from the glossary.
  const lengthRatio =
    Math.min(left.length, right.length) / Math.max(left.length, right.length);
  const lengthFactor = Math.min(1, Math.sqrt(4 * lengthRatio));
  const literal = surface * lengthFactor;
  // A detailed syllabus and a title-only entry can still agree on the subject.
  const whole = conceptDice(left, right, "concepts") * lengthFactor;
  const concepts =
    left.titleConcepts.total + right.titleConcepts.total > 0
      ? (conceptDice(left, right, "titleConcepts") + whole) / 2
      : whole;
  const score = literal + CONCEPT_WEIGHT * Math.max(0, concepts - literal);
  return roundScore(clampUnit(score));
}

/**
 * Symmetric multilingual lexical similarity in `[0, 1]` without corpus
 * statistics: shared academic concepts, folded stems and character 4-gram
 * cosine, so academic cognates across languages (e.g. "Sistemas Operativos"
 * and "Operating Systems") score above unrelated courses. Returns `0` when
 * either text has no meaningful alphanumeric content.
 */
export function computeMultilingualLexicalSimilarity(
  leftText: string,
  rightText: string,
): number {
  return lexicalSimilarity(
    weightText(analyzeText(new Map(), "", leftText), null),
    weightText(analyzeText(new Map(), "", rightText), null),
    null,
  );
}

/**
 * Raw cosine similarity in `[-1, 1]`, rounded to 6 decimals. Returns `null`
 * when either vector is empty, lengths differ, any element is not finite, or
 * either vector has zero norm.
 */
export function computeRawCosineSimilarity(
  left: readonly number[],
  right: readonly number[],
): number | null {
  if (left.length === 0 || left.length !== right.length) return null;
  let dot = 0;
  let leftNorm = 0;
  let rightNorm = 0;
  for (let i = 0; i < left.length; i += 1) {
    const a = left[i];
    const b = right[i];
    if (
      a === undefined ||
      b === undefined ||
      !Number.isFinite(a) ||
      !Number.isFinite(b)
    ) {
      return null;
    }
    dot += a * b;
    leftNorm += a * a;
    rightNorm += b * b;
  }
  if (leftNorm === 0 || rightNorm === 0) return null;
  const cosine = dot / (Math.sqrt(leftNorm) * Math.sqrt(rightNorm));
  if (!Number.isFinite(cosine)) return null;
  return roundScore(Math.min(1, Math.max(-1, cosine)));
}

/**
 * Cosine similarity mapped linearly from `[-1, 1]` to `[0, 1]` via
 * `(cos + 1) / 2`, rounded to 6 decimals. `null` in the same cases as
 * `computeRawCosineSimilarity`.
 */
export function computeVectorSimilarity(
  left: readonly number[],
  right: readonly number[],
): number | null {
  const raw = computeRawCosineSimilarity(left, right);
  if (raw === null) return null;
  return roundScore(clampUnit((raw + 1) / 2));
}

/** Normalised cosine similarity in `[0, 1]` (alias of `computeVectorSimilarity`). */
export function computeCosineSimilarity(
  left: readonly number[],
  right: readonly number[],
): number | null {
  return computeVectorSimilarity(left, right);
}

type HybridWeights = { vector: number; lexical: number };

function resolveWeights(
  vectorWeight: number | undefined,
  lexicalWeight: number | undefined,
): HybridWeights {
  const vector = vectorWeight ?? DEFAULT_HYBRID_VECTOR_WEIGHT;
  const lexical = lexicalWeight ?? DEFAULT_HYBRID_LEXICAL_WEIGHT;
  const valid =
    Number.isFinite(vector) &&
    Number.isFinite(lexical) &&
    vector >= 0 &&
    lexical >= 0 &&
    vector + lexical > 0;
  if (!valid) {
    return {
      vector: DEFAULT_HYBRID_VECTOR_WEIGHT,
      lexical: DEFAULT_HYBRID_LEXICAL_WEIGHT,
    };
  }
  const total = vector + lexical;
  return { vector: vector / total, lexical: lexical / total };
}

function vectorSimilarityFor(
  originId: string,
  destinationId: string,
  vectors: ReadonlyMap<string, readonly number[]> | undefined,
): number | null {
  if (!vectors) return null;
  const origin = vectors.get(originId);
  const destination = vectors.get(destinationId);
  if (!origin || !destination) return null;
  return computeVectorSimilarity(origin, destination);
}

function blend(
  lexicalScore: number,
  vectorScore: number | null,
  weights: HybridWeights,
): PairHybridScore {
  if (vectorScore === null) {
    return {
      lexicalScore,
      vectorScore: null,
      hybridScore: lexicalScore,
      mode: "lexical_only",
    };
  }
  return {
    lexicalScore,
    vectorScore,
    hybridScore: roundScore(
      clampUnit(weights.vector * vectorScore + weights.lexical * lexicalScore),
    ),
    mode: "hybrid",
  };
}

/**
 * Scores one `(origin, destination)` pair with the same formula as
 * `rankCandidateEditions`. Pass the destination `corpus` to reproduce ranking
 * scores exactly; without it every term weighs the same.
 */
export function computePairHybridScore(
  input: ComputePairHybridScoreInput,
): PairHybridScore {
  const corpus = input.corpus ?? null;
  const lexicalScore = lexicalSimilarity(
    weightText(analyzeEdition(input.origin), corpus),
    weightText(analyzeEdition(input.destination), corpus),
    corpus,
  );
  const vectorScore = vectorSimilarityFor(
    input.origin.editionId,
    input.destination.editionId,
    input.vectorsByEditionId,
  );
  return blend(
    lexicalScore,
    vectorScore,
    resolveWeights(input.vectorWeight, input.lexicalWeight),
  );
}

function compareText(left: string, right: string): number {
  if (left === right) return 0;
  return left < right ? -1 : 1;
}

function isBetterPair(
  candidate: PairHybridScore,
  candidateOrigin: AnalysisEditionInput,
  best: PairHybridScore,
  bestOrigin: AnalysisEditionInput,
): boolean {
  if (candidate.hybridScore !== best.hybridScore) {
    return candidate.hybridScore > best.hybridScore;
  }
  if (candidate.lexicalScore !== best.lexicalScore) {
    return candidate.lexicalScore > best.lexicalScore;
  }
  const byCode = compareText(candidateOrigin.code, bestOrigin.code);
  if (byCode !== 0) return byCode < 0;
  return compareText(candidateOrigin.editionId, bestOrigin.editionId) < 0;
}

function scoreDestinationAgainstOrigins(
  destination: { edition: AnalysisEditionInput; analyzed: AnalyzedText },
  origins: readonly {
    edition: AnalysisEditionInput;
    analyzed: WeightedText;
  }[],
  gramDots: ReturnType<typeof indexOriginGrams>,
  corpus: CandidateRankingCorpus,
  vectorsByEditionId: ReadonlyMap<string, readonly number[]> | undefined,
  weights: HybridWeights,
): RankedCandidateScoreWithPairs {
  const weighted = weightText(destination.analyzed, corpus);
  const dots = gramDots(weighted);
  let best: PairHybridScore | null = null;
  let bestOrigin: AnalysisEditionInput | null = null;
  const pairScoresByOriginEditionId = new Map<string, PairHybridScore>();

  for (const [position, origin] of origins.entries()) {
    const score = blend(
      lexicalSimilarity(origin.analyzed, weighted, corpus, dots[position]),
      vectorSimilarityFor(
        origin.edition.editionId,
        destination.edition.editionId,
        vectorsByEditionId,
      ),
      weights,
    );
    pairScoresByOriginEditionId.set(origin.edition.editionId, score);
    if (
      best === null ||
      bestOrigin === null ||
      isBetterPair(score, origin.edition, best, bestOrigin)
    ) {
      best = score;
      bestOrigin = origin.edition;
    }
  }

  return {
    editionId: destination.edition.editionId,
    bestOriginEditionId: bestOrigin?.editionId ?? null,
    lexicalScore: best?.lexicalScore ?? 0,
    vectorScore: best?.vectorScore ?? null,
    hybridScore: best?.hybridScore ?? 0,
    mode: best?.mode ?? "lexical_only",
    pairScoresByOriginEditionId,
  };
}

/**
 * Same ranking as `rankCandidateEditions`, also retaining each destination's
 * per-origin pair scores computed against the full destination catalogue
 * (D30, #338).
 */
export function rankCandidateEditionsWithPairScores(
  input: RankCandidateEditionsInput,
): RankedCandidateScoreWithPairs[] {
  const weights = resolveWeights(input.vectorWeight, input.lexicalWeight);
  const cache: TokenCache = new Map();
  const destinations = input.destinationEditions.map((edition) => ({
    edition,
    analyzed: analyzeEdition(edition, cache),
  }));
  const corpus = buildCorpusFromAnalyzed(destinations.map((d) => d.analyzed));
  const origins = input.originEditions.map((edition) => ({
    edition,
    analyzed: weightText(analyzeEdition(edition, cache), corpus),
  }));

  const gramDots = indexOriginGrams(origins.map((origin) => origin.analyzed));
  const ranked = destinations.map((destination) => ({
    result: scoreDestinationAgainstOrigins(
      destination,
      origins,
      gramDots,
      corpus,
      input.vectorsByEditionId,
      weights,
    ),
    code: destination.edition.code,
  }));

  ranked.sort((left, right) => {
    if (left.result.hybridScore !== right.result.hybridScore) {
      return right.result.hybridScore - left.result.hybridScore;
    }
    if (left.result.lexicalScore !== right.result.lexicalScore) {
      return right.result.lexicalScore - left.result.lexicalScore;
    }
    const byCode = compareText(left.code, right.code);
    if (byCode !== 0) return byCode;
    return compareText(left.result.editionId, right.result.editionId);
  });

  return ranked.map((entry) => entry.result);
}

/**
 * Ranks destination editions against the student's origin editions.
 *
 * - Lexical score: corpus-aware BM25 (IDF over the destination catalogue)
 *   plus character 4-grams and academic concepts, per origin edition; the
 *   best-matching origin edition is reported as `bestOriginEditionId`.
 * - Hybrid score: when both editions of a pair have valid, same-dimension
 *   vectors, `vectorWeight * vectorScore + lexicalWeight * lexicalScore`
 *   (weights normalised to sum 1). Otherwise the pair falls back to
 *   `lexical_only` with `hybridScore = lexicalScore`.
 * - Order: `hybridScore` desc, `lexicalScore` desc, `code` asc, `editionId`
 *   asc.
 */
export function rankCandidateEditions(
  input: RankCandidateEditionsInput,
): RankedCandidateScore[] {
  return rankCandidateEditionsWithPairScores(input).map(
    ({ pairScoresByOriginEditionId: _pairScores, ...score }) => score,
  );
}

type GuideText = Pick<
  AnalysisEditionInput,
  "title" | "contents" | "learningOutcomes"
>;

/**
 * The subjects two guides are both about, named in Spanish: the one in the
 * title of each guide has to appear in the other. It reads the concepts of the
 * ranking and changes no score. Empty when a title names no known subject, so
 * nothing is claimed about it. Takes one guide first to compare it with many.
 */
export function subjectsSharedWith(
  guide: GuideText,
): (other: GuideText) => string[] {
  const read = (title: string, ...fields: string[]) =>
    weightText(analyzeText(new Map(), title, ...fields), null);
  const whole = ({ title, contents, learningOutcomes }: GuideText) =>
    read(title, contents ?? "", learningOutcomes ?? "");
  const named = (from: WeightedText, to: WeightedText) =>
    [...from.titleConcepts.weights.keys()].filter(
      (id) =>
        to.concepts.weights.has(id) &&
        conceptCredit(id, from, to) === 1 &&
        conceptCredit(id, to, from) === 1,
    );
  const own = whole(guide);
  const names: Readonly<Record<string, { es: string | string[] }>> = glossary;
  return (other) => {
    // The title alone decides its subjects: most guides stop here, unread.
    const titled = [...read(other.title).titleConcepts.weights.keys()];
    if (!titled.some((id) => own.concepts.weights.has(id))) return [];
    const theirs = whole(other);
    const [there, back] = [named(own, theirs), named(theirs, own)];
    if (there.length === 0 || back.length === 0) return [];
    return [...new Set([...there, ...back])]
      .flatMap((id) => [names[id]?.es ?? []].flat().slice(0, 1))
      .sort();
  };
}
