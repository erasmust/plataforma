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

/**
 * Directional BM25 normalised to `[0, 1]`: the IDF-weighted share of query
 * terms found in the document, each term saturated at 1.
 */
function directionalBm25(
  query: AnalyzedText,
  document: AnalyzedText,
  corpus: CandidateRankingCorpus | null,
  averageLength: number,
): number {
  const lengthRatio = averageLength > 0 ? document.length / averageLength : 1;
  const lengthNorm = BM25_K1 * (1 - BM25_B + BM25_B * lengthRatio);
  let matched = 0;
  let possible = 0;
  for (const [term, queryFrequency] of query.terms) {
    const weight =
      ((queryFrequency * (BM25_K3 + 1)) / (queryFrequency + BM25_K3)) *
      inverseDocumentFrequency(corpus, "term", term);
    possible += weight;
    const tf = document.terms.get(term) ?? 0;
    if (tf > 0) {
      matched += weight * Math.min(1, (tf * (BM25_K1 + 1)) / (tf + lengthNorm));
    }
  }
  return possible > 0 ? matched / possible : 0;
}

type WeightedText = AnalyzedText & { readonly gramNormSquared: number };

/** Compute each guide's TF-IDF weights and squared norm once per catalogue,
 * not once per pair. Keep the same unrounded products as the single-pair API. */
function weightGrams(
  text: AnalyzedText,
  corpus: CandidateRankingCorpus | null,
): WeightedText {
  const grams = new Map<string, number>();
  let gramNormSquared = 0;
  for (const [gram, frequency] of text.grams) {
    const weight =
      (1 + Math.log(frequency)) *
      inverseDocumentFrequency(corpus, "gram", gram);
    grams.set(gram, weight);
    gramNormSquared += weight * weight;
  }
  return { ...text, grams, gramNormSquared };
}

/** TF-IDF cosine over character 4-grams, in [0, 1]. */
function ngramCosine(left: WeightedText, right: WeightedText): number {
  if (!left.gramNormSquared || !right.gramNormSquared) return 0;
  let dot = 0;
  for (const [gram, weight] of left.grams) {
    const other = right.grams.get(gram);
    if (other !== undefined) dot += weight * other;
  }
  return dot / Math.sqrt(left.gramNormSquared * right.gramNormSquared);
}

/**
 * Weighted Dice over unique concepts. Also measure the overlap of titles
 * separately: a detailed syllabus and a title-only entry can still agree on
 * the subject. Without a title match only the full-text channel contributes.
 */
function conceptSimilarity(
  left: AnalyzedText,
  right: AnalyzedText,
  corpus: CandidateRankingCorpus | null,
  lengthFactor: number,
): number {
  let shared = 0;
  let total = 0;
  let sharedTitle = 0;
  let titleTotal = 0;
  for (const [id, weight] of left.concepts) {
    const idf = inverseDocumentFrequency(corpus, "concept", id);
    const other = right.concepts.get(id) ?? 0;
    shared += idf * Math.min(weight, other);
    total += idf * weight;
    if (weight === TITLE_REPEAT) {
      // Dampen IDF in short titles so an unseen qualifier does not
      // overwhelm the subject shared with a more general title.
      titleTotal += Math.sqrt(idf);
      if (other === TITLE_REPEAT) sharedTitle += Math.sqrt(idf);
    }
  }
  for (const [id, weight] of right.concepts) {
    const idf = inverseDocumentFrequency(corpus, "concept", id);
    total += idf * weight;
    if (weight === TITLE_REPEAT) titleTotal += Math.sqrt(idf);
  }
  const whole = total > 0 ? (2 * shared) / total : 0;
  if (titleTotal === 0) return whole * lengthFactor;
  const titles = (2 * sharedTitle) / titleTotal;
  return (titles + whole * lengthFactor) / 2;
}

function lexicalSimilarity(
  left: WeightedText,
  right: WeightedText,
  corpus: CandidateRankingCorpus | null,
): number {
  if (left.length === 0 || right.length === 0) return 0;
  const averageLength =
    corpus && corpus.averageLength > 0
      ? corpus.averageLength
      : (left.length + right.length) / 2;
  const bm25 =
    (directionalBm25(left, right, corpus, averageLength) +
      directionalBm25(right, left, corpus, averageLength)) /
    2;
  const ngram = ngramCosine(left, right);
  const surface = LEXICAL_BM25_WEIGHT * bm25 + LEXICAL_NGRAM_WEIGHT * ngram;
  // Allow different translation lengths and title repetition. Beyond
  // a fourfold difference, also discount disproportionately long
  // documents, even when their extra terms are absent from the glossary.
  const lengthRatio =
    Math.min(left.length, right.length) / Math.max(left.length, right.length);
  const lengthFactor = Math.min(1, Math.sqrt(4 * lengthRatio));
  const literal = surface * lengthFactor;
  const concepts = conceptSimilarity(left, right, corpus, lengthFactor);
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
    weightGrams(analyzeText("", leftText), null),
    weightGrams(analyzeText("", rightText), null),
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
    weightGrams(analyzeEdition(input.origin), corpus),
    weightGrams(analyzeEdition(input.destination), corpus),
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
  corpus: CandidateRankingCorpus,
  vectorsByEditionId: ReadonlyMap<string, readonly number[]> | undefined,
  weights: HybridWeights,
): RankedCandidateScoreWithPairs {
  const weighted = weightGrams(destination.analyzed, corpus);
  let best: PairHybridScore | null = null;
  let bestOrigin: AnalysisEditionInput | null = null;
  const pairScoresByOriginEditionId = new Map<string, PairHybridScore>();

  for (const origin of origins) {
    const score = blend(
      lexicalSimilarity(origin.analyzed, weighted, corpus),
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
    analyzed: weightGrams(analyzeEdition(edition), corpus),
  }));

  const ranked = destinations.map((destination) => ({
    result: scoreDestinationAgainstOrigins(
      destination,
      origins,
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
