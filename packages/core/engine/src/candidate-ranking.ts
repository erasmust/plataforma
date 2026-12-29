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
/** How fast a title loses its concepts as fewer of its words are explained. A
 * half-explained title keeps an eighth, less than a clear likeness in words. */
const TITLE_STEEPNESS = 3;
/** Credit for a concept named only inside a longer one ("psychology" in
 * "developmental psychology"). */
const NESTED_CREDIT = 0.75;
/** Concepts of the syllabus count little: with `n` in common, n / (n + k). */
const BODY_CONCEPT_WEIGHT = 0.3;
const BODY_CONCEPT_HALF = 2;
/** Longer than any title. It bounds the comparison of two of them. */
const MAX_TITLE_WORDS = 40;
const BM25_K1 = 1.2;
const BM25_B = 0.75;
const BM25_K3 = 1.2;
/** Title tokens count this many times in the searchable text. */
const TITLE_REPEAT = 3;
const MIN_TOKEN_LENGTH = 3;
const STEM_LENGTH = 5;
const NGRAM_SIZE = 4;
const SCORE_SCALE = 1_000_000;
/** No expression of the glossary crosses one of these. */
const PHRASE_LIMITS = /[.,;:!?|•]+/;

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

/** Words for level, format and the plain study of a subject, and particles.
 * A title does not need a concept to explain them. */
const LEVEL_WORDS = wordSet(
  "fundamentos principios elementos bases nociones conceptos básico básica básicos básicas general generales elemental intermedio intermedia avanzado avanzada avanzados avanzadas superior aplicado aplicada aplicados aplicadas moderno moderna ampliación complementos profundización tópicos temas teoría métodos técnicas prácticas práctica laboratorio seminario taller sistemas",
  "fundamentals foundations principles elements basics basic concepts general elementary introductory intermediate advanced higher applied modern further topics theory methods techniques practice practical laboratory lab seminar workshop systems",
  "fondamenti principi elementi base generale elementare intermedio avanzato avanzata applicato applicata moderno moderna complementi approfondimenti temi teoria metodi tecniche pratica laboratorio seminario sistemi",
  "fondements principes éléments notions générale général élémentaire intermédiaire avancé avancée avancés avancées appliqué appliquée appliqués appliquées moderne compléments approfondissement thèmes théorie méthodes techniques pratique pratiques travaux laboratoire séminaire atelier systèmes",
  "Grundlagen Grundzüge Grundbegriffe Prinzipien Elemente allgemeine allgemeinen elementare fortgeschrittene höhere höheren angewandte angewandten moderne Theorie Methoden Techniken Praxis Praktikum Übung Übungen Vorlesung Seminar Labor Systeme",
  "análisis diseño estudio analysis design study analisi progettazione studio analyse conception étude Entwurf análise projeto estudo",
  "dell nell sull dall dalla dallo dalle allo nello sullo avec using mediante",
  "noções princípios geral intermediário avançado avançada avançados avançadas aplicado aplicada tópicos teoria técnicas prática laboratório seminário oficina",
);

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

/** A content word of a title and the concepts whose expression includes it,
 * from the longest one. */
type TitleWord = { readonly word: string; readonly ids: readonly string[] };
type WeightedTitleWord = TitleWord & { readonly rarity: number };

type AnalyzedText = {
  /** Folded stem → weighted term frequency. */
  readonly terms: ReadonlyMap<string, number>;
  /** Character 4-gram → weighted frequency. */
  readonly grams: ReadonlyMap<string, number>;
  /** Concepts of the whole guide, counted once even across translations. */
  readonly concepts: ReadonlySet<string>;
  readonly title: readonly TitleWord[];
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
      for (const form of language === "de"
        ? forms.flatMap(germanCases)
        : forms) {
        let node = root;
        for (const word of wordsOf(form)) {
          let child = node.next.get(word);
          if (!child) {
            child = { next: new Map() };
            node.next.set(word, child);
          }
          node = child;
        }
        node.id = id;
      }
    }
  }
  return root;
}

const phrases = indexGlossary();

type ConceptSpan = { id: string; start: number; end: number };

/** Every name of the glossary in a phrase, both ends included. */
function conceptSpans(words: readonly string[]): ConceptSpan[] {
  const spans: ConceptSpan[] = [];
  for (let start = 0; start < words.length; start++) {
    let node = phrases;
    for (let end = start; end < words.length; end++) {
      const next = node.next.get(words[end] ?? "");
      if (!next) break;
      node = next;
      if (node.id !== undefined) spans.push({ id: node.id, start, end });
    }
  }
  return spans;
}

/** Concepts that cover each word, the longest expression first and then the
 * nested ones ("algorithms" in "analysis of algorithms"). Linear: no expression
 * is longer than a few words. */
function conceptsByWord(words: readonly string[]): string[][] {
  const covers = words.map((): string[] => []);
  const longest = words.map(() => 0);
  for (const { id, start, end } of conceptSpans(words)) {
    const size = end - start + 1;
    for (let i = start; i <= end; i++) {
      if (size > (longest[i] ?? 0)) {
        longest[i] = size;
        covers[i]?.unshift(id);
      } else covers[i]?.push(id);
    }
  }
  return covers;
}

function isContentWord(word: string): boolean {
  return (
    word.length >= MIN_TOKEN_LENGTH &&
    !/\d|^[ivx]+$/.test(word) &&
    !STOPWORDS.has(word) &&
    !LEVEL_WORDS.has(word)
  );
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
  const concepts = new Set<string>();
  const titleWords: TitleWord[] = [];
  function addField(text: string, weight: number): number {
    const tokens: string[] = [];
    let first: string | undefined;
    for (const phrase of text.split(PHRASE_LIMITS)) {
      const words = wordsOf(phrase);
      for (const [i, ids] of conceptsByWord(words).entries()) {
        const word = words[i] ?? "";
        // One expression is one piece of evidence, whatever it contains.
        if (ids[0] !== undefined) concepts.add(ids[0]);
        if (weight === TITLE_REPEAT && isContentWord(word)) {
          titleWords.push({ word: foldToken(word), ids });
        }
      }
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
    concepts,
    title: titleWords.slice(0, MAX_TITLE_WORDS),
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

/** What a guide says of one subject, in its own words. */
export type AcademicMention = {
  /** As it is written in the guide. */
  text: string;
  /** One word names many things: «física» is also in «educación física». */
  oneWord: boolean;
  /** Parts of the words of the title and of the phrases of the syllabus that
   * are about it, from 0 to 1. */
  title: number;
  syllabus: number;
  /** The title has words that no subject of the glossary explains. */
  qualified: boolean;
};

/** Subjects of the glossary by their id, the same in every language. */
export type AcademicEvidence = ReadonlyMap<string, AcademicMention>;

type EvidenceText = Pick<
  AnalysisEditionInput,
  "editionId" | "title" | "contents" | "learningOutcomes"
>;

/** What a title says: normalized, without particles nor course numbers. */
export const titleWordsOf = (title: string): string[] =>
  wordsOf(title).filter(
    (word) =>
      word.length >= MIN_TOKEN_LENGTH &&
      !/^(\d+|[ivx]+)$/.test(word) &&
      !STOPWORDS.has(word),
  );

function readEvidence(edition: EvidenceText): AcademicEvidence {
  const found = new Map<
    string,
    { text: string; oneWord: boolean; title: number; syllabus: number }
  >();
  /** Counts the words of a title or the phrases of a syllabus. */
  const read = (text: string, field: "title" | "syllabus") => {
    let total = 0;
    let unexplained = 0;
    for (const phrase of text.normalize("NFC").split(PHRASE_LIMITS)) {
      const tokens = [...phrase.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].flatMap(
        ({ 0: text, index }) =>
          (/^[a-z0-9]+$/i.test(text)
            ? [text.toLowerCase()]
            : wordsOf(text)
          ).map((word) => ({ word, from: index, to: index + text.length })),
      );
      const all = conceptSpans(tokens.map((t) => t.word));
      // Inside a longer name it is another subject: «programming» of «linear
      // programming».
      const spans = all.filter(
        ({ start, end }) =>
          !all.some(
            (s) =>
              s.start <= start && s.end >= end && s.end - s.start > end - start,
          ),
      );
      for (const { id, start, end } of spans)
        if (!found.has(id))
          found.set(id, {
            text: phrase
              .slice(tokens[start]?.from, tokens[end]?.to)
              .replace(/\s+/g, " "),
            oneWord: start === end,
            title: 0,
            syllabus: 0,
          });
      const words = tokens.flatMap(({ word }, i) =>
        isContentWord(word)
          ? [spans.filter((s) => s.start <= i && s.end >= i).map((s) => s.id)]
          : [],
      );
      const parts =
        field === "title" ? words : words.length ? [words.flat()] : [];
      for (const ids of parts) {
        total++;
        if (ids.length === 0) unexplained++;
        for (const id of new Set(ids)) {
          const mention = found.get(id);
          if (mention) mention[field]++;
        }
      }
    }
    for (const mention of found.values()) mention[field] /= total || 1;
    return unexplained;
  };
  const qualified = read(edition.title, "title") > 0;
  read(
    `${edition.contents ?? ""}. ${edition.learningOutcomes ?? ""}`,
    "syllabus",
  );
  return new Map([...found].map(([id, m]) => [id, { ...m, qualified }]));
}

/** Room for two large catalogues; the oldest guides go first. */
export const EVIDENCE_CACHE_SIZE = 2000;
const evidenceCache = new Map<
  string,
  { edition: EvidenceText; evidence: AcademicEvidence }
>();

/**
 * What a guide talks about, with the literal words that say it, so that a
 * reader can look them up in both guides. It takes no part in any score.
 * Reading a catalogue takes time and its guides hardly change, so it is kept
 * in memory while the texts are the same.
 */
export function academicEvidenceOf(edition: EvidenceText): AcademicEvidence {
  const { editionId, title, contents, learningOutcomes } = edition;
  const known = evidenceCache.get(editionId);
  evidenceCache.delete(editionId);
  const entry =
    known &&
    known.edition.title === title &&
    known.edition.contents === contents &&
    known.edition.learningOutcomes === learningOutcomes
      ? known
      : {
          edition: { editionId, title, contents, learningOutcomes },
          evidence: readEvidence(edition),
        };
  evidenceCache.set(editionId, entry);
  const [oldest] = evidenceCache.keys();
  if (evidenceCache.size > EVIDENCE_CACHE_SIZE && oldest !== undefined)
    evidenceCache.delete(oldest);
  return entry.evidence;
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
    for (const id of document.concepts) {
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
  readonly title: readonly WeightedTitleWord[];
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
  let conceptTotal = 0;
  for (const id of text.concepts) {
    const idf = conceptIdf(id);
    concepts.set(id, idf);
    conceptTotal += idf;
  }
  return {
    length: text.length,
    terms: text.terms,
    query: { weights: query, total: queryTotal },
    grams,
    gramNormSquared,
    concepts: { weights: concepts, total: conceptTotal },
    title: text.title.map(({ word, ids }) => ({
      word,
      ids,
      rarity: ids[0] === undefined ? 0 : conceptIdf(ids[0]),
    })),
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

const titleConcepts = (title: readonly TitleWord[]) =>
  new Set(title.flatMap(({ ids }) => ids));

/**
 * How much of a title the shared concepts explain, from 0 to 1. Any other word
 * may give the concept another sense ("payroll calculus"), unless the other
 * title has a cognate. A second subject counts by its rarity, so "signals and
 * labour law" is mostly about the rarer one.
 */
function explainedTitle(
  title: readonly WeightedTitleWord[],
  other: readonly WeightedTitleWord[],
  shared: ReadonlySet<string>,
): number {
  // A word the shared concept already covers in the other title is spent:
  // "signs" is not a second match for "signals".
  const spare = other.filter(({ ids }) => !ids.some((id) => shared.has(id)));
  const rarest = Math.max(
    ...title.map(({ ids, rarity }) =>
      ids.some((id) => shared.has(id)) ? rarity : 0,
    ),
  );
  let explained = 0;
  let total = 0;
  for (const { word, ids, rarity } of title) {
    let credit = 0;
    if (shared.has(ids[0] ?? "")) credit = 1;
    else if (ids.some((id) => shared.has(id))) credit = NESTED_CREDIT;
    else if (spare.some((entry) => areCognates(word, entry.word))) credit = 1;
    explained += credit;
    total += credit === 0 && ids.length > 0 ? Math.min(1, rarity / rarest) : 1;
  }
  return (explained / total) ** TITLE_STEEPNESS;
}

/** Agreement on the subject from 0 to 1: first the titles, which can settle it,
 * and then the other concepts, which need company to count. */
function conceptSimilarity(
  left: WeightedText,
  right: WeightedText,
  lengthFactor: number,
): number {
  const leftTitle = titleConcepts(left.title);
  const rightTitle = titleConcepts(right.title);
  const inBothTitles = new Set(
    [...leftTitle].filter((id) => rightTitle.has(id)),
  );
  const title =
    inBothTitles.size === 0
      ? 0
      : explainedTitle(left.title, right.title, inBothTitles) *
        explainedTitle(right.title, left.title, inBothTitles);
  let shared = 0;
  let count = 0;
  for (const [id, weight] of left.concepts.weights) {
    if (!right.concepts.weights.has(id) || inBothTitles.has(id)) continue;
    shared += weight;
    count += 1;
  }
  if (count === 0) return title;
  const dice = (2 * shared) / (left.concepts.total + right.concepts.total);
  const body =
    BODY_CONCEPT_WEIGHT *
    lengthFactor *
    dice *
    (count / (count + BODY_CONCEPT_HALF));
  return title + (1 - title) * body;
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
  const concepts = conceptSimilarity(left, right, lengthFactor);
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
    weightText(analyzeText(new Map(), leftText), null),
    weightText(analyzeText(new Map(), rightText), null),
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
