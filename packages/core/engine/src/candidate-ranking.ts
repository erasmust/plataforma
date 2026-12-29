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

type AnalyzedText = {
  /** Folded stem → weighted term frequency. */
  readonly terms: ReadonlyMap<string, number>;
  /** Character 4-gram → weighted frequency. */
  readonly grams: ReadonlyMap<string, number>;
  /** Concept id → strongest field, counted once even across translations. */
  readonly concepts: ReadonlyMap<string, number>;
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

// Compile once. Look up whole words before stemming, folding or dropping
// prepositions. Keep nested subjects ("algorithms" in "analysis of algorithms").
function indexGlossary(): PhraseNode {
  const root: PhraseNode = { next: new Map() };
  for (const [id, translations] of Object.entries(glossary)) {
    for (const variants of Object.values(translations)) {
      for (const form of [variants].flat()) {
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

function collectConcepts(
  words: readonly string[],
  weight: number,
  concepts: Map<string, number>,
): void {
  for (let start = 0; start < words.length; start++) {
    let node = phrases;
    for (let i = start; i < words.length; i++) {
      const next = node.next.get(words[i] ?? "");
      if (!next) break;
      node = next;
      if (node.id)
        concepts.set(node.id, Math.max(weight, concepts.get(node.id) ?? 0));
    }
  }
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

function addTokens(
  tokens: readonly string[],
  weight: number,
  terms: Map<string, number>,
  grams: Map<string, number>,
): number {
  for (const token of tokens) {
    addCount(terms, stemToken(token), weight);
    const padded = `_${token}_`;
    for (let i = 0; i + NGRAM_SIZE <= padded.length; i += 1) {
      addCount(grams, padded.slice(i, i + NGRAM_SIZE), weight);
    }
  }
  return tokens.length * weight;
}

function analyzeText(title: string, ...fields: string[]): AnalyzedText {
  const terms = new Map<string, number>();
  const grams = new Map<string, number>();
  const concepts = new Map<string, number>();
  function addField(text: string, weight: number): number {
    const tokens: string[] = [];
    let first: string | undefined;
    for (const phrase of text.split(/[.,;:!?|]+/)) {
      const words = wordsOf(phrase);
      first ??= words[0];
      collectConcepts(words, weight, concepts);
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
    return addTokens(tokens, weight, terms, grams);
  }
  let length = addField(title, TITLE_REPEAT);
  for (const field of fields) length += addField(field, 1);
  return { terms, grams, concepts, length };
}

function analyzeEdition(edition: AnalysisEditionInput): AnalyzedText {
  return analyzeText(
    edition.title,
    edition.contents ?? "",
    edition.learningOutcomes ?? "",
  );
}

/** What a guide says of one subject, in its own words. */
export type AcademicMention = {
  /** As it is written in the guide. */
  text: string;
  inTitle: boolean;
  /** One word names many things: «física» is also in «educación física». */
  oneWord: boolean;
  /** Words of the title, normalized, that this subject leaves out. */
  besides: readonly string[];
};

/** Subjects of the glossary by their id, the same in every language. */
export type AcademicEvidence = ReadonlyMap<string, AcademicMention>;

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
      if (node.id) spans.push({ id: node.id, start, end });
    }
  }
  return spans;
}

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
  const found = new Map<string, AcademicMention>();
  const titleWords = wordsOf(edition.title);
  const read = (field: string, inTitle: boolean) => {
    let before = 0;
    // The same limits of a phrase as the ranking.
    for (const phrase of field.normalize("NFC").split(/[.,;:!?|]+/)) {
      const tokens = [...phrase.matchAll(/[\p{L}\p{N}\p{M}]+/gu)].flatMap(
        ({ 0: text, index }) =>
          (/^[a-z0-9]+$/i.test(text)
            ? [text.toLowerCase()]
            : wordsOf(text)
          ).map((word) => ({ word, from: index, to: index + text.length })),
      );
      const spans = conceptSpans(tokens.map((t) => t.word));
      for (const { id, start, end } of spans) {
        // The title is read first. Inside a longer name it is another
        // subject: «programming» of «linear programming».
        if (
          found.has(id) ||
          spans.some(
            (s) =>
              s.start <= start && s.end >= end && s.end - s.start > end - start,
          )
        )
          continue;
        found.set(id, {
          text: phrase
            .slice(tokens[start]?.from, tokens[end]?.to)
            .replace(/\s+/g, " "),
          inTitle,
          oneWord: start === end,
          besides: inTitle
            ? titleWords.filter(
                (word, i) =>
                  (i < before + start || i > before + end) &&
                  word.length >= MIN_TOKEN_LENGTH &&
                  !/\d|^[ivx]+$/.test(word) &&
                  !STOPWORDS.has(word),
              )
            : [],
        });
      }
      before += tokens.length;
    }
  };
  read(edition.title, true);
  read(edition.contents ?? "", false);
  read(edition.learningOutcomes ?? "", false);
  return found;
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

function inverseDocumentFrequency(
  corpus: CandidateRankingCorpus | null,
  frequencies: "term" | "gram" | "concept",
  key: string,
): number {
  if (!corpus || corpus.documentCount === 0) return 1;
  const table = corpus[`${frequencies}DocumentFrequency`];
  const df = table.get(key) ?? 0;
  const n = corpus.documentCount;
  return Math.log(1 + (n - df + 0.5) / (df + 0.5));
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
  return {
    documentCount: documents.length,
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
  return buildCorpusFromAnalyzed(destinationEditions.map(analyzeEdition));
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
};

/** All IDF lookups depend only on the guide and the eligible catalogue.
 * Keep the unrounded weights for reuse across all its pairs. */
function weightText(
  text: AnalyzedText,
  corpus: CandidateRankingCorpus | null,
): WeightedText {
  const query = new Map<string, number>();
  let queryTotal = 0;
  for (const [term, frequency] of text.terms) {
    const weight =
      ((frequency * (BM25_K3 + 1)) / (frequency + BM25_K3)) *
      inverseDocumentFrequency(corpus, "term", term);
    query.set(term, weight);
    queryTotal += weight;
  }

  const grams = new Map<string, number>();
  let gramNormSquared = 0;
  for (const [gram, frequency] of text.grams) {
    const weight =
      (1 + Math.log(frequency)) *
      inverseDocumentFrequency(corpus, "gram", gram);
    grams.set(gram, weight);
    gramNormSquared += weight * weight;
  }

  const concepts = new Map<string, number>();
  const titles = new Map<string, number>();
  let conceptTotal = 0;
  let titleTotal = 0;
  for (const [id, fieldWeight] of text.concepts) {
    const idf = inverseDocumentFrequency(corpus, "concept", id);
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

function weightedDice(left: WeightedBag, right: WeightedBag): number {
  const total = left.total + right.total;
  if (total === 0) return 0;
  let shared = 0;
  for (const [id, weight] of left.weights) {
    shared += Math.min(weight, right.weights.get(id) ?? 0);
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
  const whole = weightedDice(left.concepts, right.concepts) * lengthFactor;
  const concepts =
    left.titleConcepts.total + right.titleConcepts.total > 0
      ? (weightedDice(left.titleConcepts, right.titleConcepts) + whole) / 2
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
    weightText(analyzeText("", leftText), null),
    weightText(analyzeText("", rightText), null),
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
  const destinations = input.destinationEditions.map((edition) => ({
    edition,
    analyzed: analyzeEdition(edition),
  }));
  const corpus = buildCorpusFromAnalyzed(destinations.map((d) => d.analyzed));
  const origins = input.originEditions.map((edition) => ({
    edition,
    analyzed: weightText(analyzeEdition(edition), corpus),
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
