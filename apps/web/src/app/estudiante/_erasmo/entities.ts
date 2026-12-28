import { distance, typoLimit, words } from "./language";

/**
 * Which of the student's courses and destinations a question names. The names
 * come from their own data, never from a list written here.
 */

export type Named = {
  id: string;
  /** Title, code and other names it answers to. */
  names: string[];
};
export type Names = { courses: Named[]; destinations: Named[] };

export type Entities = {
  /** Every one that fits as well as the best: more than one is a doubt. */
  courses: string[];
  /** In the order of the question; «Bolonia o Brno» names two. */
  destinations: string[];
  /** The question without those names, so that they do not count as intents. */
  rest: string[];
};

const EMPTY = new Set(
  `de del la el los las y e en a o u i para por con un una al the of and in
  universidad university universita universitat universite universiteit
  universidade univerza uniwersytet hochschule technische politecnico
  demostracion asignatura curso credito creditos`
    .trim()
    .split(/\s+/),
);

const ROMAN: Record<string, string> = {
  "1": "i",
  "2": "ii",
  "3": "iii",
  "4": "iv",
  "5": "v",
};
const NUMERALS = new Set(Object.values(ROMAN));
const roman = (word: string) =>
  Object.hasOwn(ROMAN, word) ? (ROMAN[word] ?? word) : word;

/**
 * Cities with another name in Spanish, for students who write the one of the
 * university or the other way round. General knowledge, not data of a centre.
 */
const CITIES: readonly (readonly string[])[] = [
  ["bolonia", "bologna"],
  ["milan", "milano"],
  ["turin", "torino"],
  ["roma", "rome"],
  ["florencia", "firenze", "florence"],
  ["venecia", "venezia", "venice"],
  ["napoles", "napoli", "naples"],
  ["padua", "padova"],
  ["genova", "genoa"],
  ["lisboa", "lisbon"],
  ["oporto", "porto"],
  ["varsovia", "warszawa", "warsaw"],
  ["cracovia", "krakow"],
  ["breslavia", "wroclaw"],
  ["praga", "praha", "prague"],
  ["viena", "wien", "vienna"],
  ["munich", "munchen"],
  ["colonia", "koln", "cologne"],
  ["dresde", "dresden"],
  ["berlin"],
  ["aquisgran", "aachen"],
  ["paris"],
  ["lyon", "lion"],
  ["marsella", "marseille"],
  ["burdeos", "bordeaux"],
  ["estrasburgo", "strasbourg"],
  ["bruselas", "brussel", "bruxelles", "brussels"],
  ["amberes", "antwerpen", "antwerp"],
  ["gante", "gent", "ghent"],
  ["lovaina", "leuven", "louvain"],
  ["estocolmo", "stockholm"],
  ["copenhague", "kobenhavn", "copenhagen"],
  ["atenas", "athens", "athina"],
  ["bucarest", "bucuresti", "bucharest"],
  ["liubliana", "ljubljana"],
  ["zurich"],
  ["ginebra", "geneve", "geneva"],
  ["basilea", "basel"],
  ["dublin"],
  ["londres", "london"],
  ["edimburgo", "edinburgh"],
];

function distinctive(name: string): string[] {
  const all = words(name).map(roman);
  const kept = all.filter((w) => !EMPTY.has(w));
  return kept.length > 0 ? kept : all;
}

function sameWord(typed: string, word: string): boolean {
  if (roman(typed) === word) return true;
  // «esta» is not «Estadística», but «estadis» is.
  if (typed.length >= 5 && word.startsWith(typed)) return true;
  if (word.length < 5 || typed.length < 5) return false;
  return distance(typed, word, typoLimit(word)) <= typoLimit(word);
}

/** «SO» for «Sistemas Operativos», only when written in capitals. */
function initials(name: string): string {
  return distinctive(name)
    .filter((w) => !NUMERALS.has(w))
    .map((w) => w[0])
    .join("");
}

type Hit = { id: string; score: number; at: number[] };

function find(
  tokens: readonly string[],
  capitals: ReadonlySet<string>,
  things: readonly Named[],
  common: ReadonlySet<string>,
): Hit[] {
  return things.flatMap((thing) => {
    let best: Hit | null = null;
    for (const name of thing.names) {
      const parts = distinctive(name);
      const at: number[] = [];
      let found = 0;
      let numeral = 0;
      let strong = false;
      for (const part of parts) {
        const i = tokens.findIndex(
          (t, n) => !at.includes(n) && sameWord(t, part),
        );
        if (i < 0) continue;
        at.push(i);
        if (NUMERALS.has(part)) numeral = 1;
        else {
          found += 1;
          // A word of everyday questions does not name a course on its own.
          if (part.length > 2 && !common.has(part)) strong = true;
        }
      }
      const letters = parts.filter((p) => !NUMERALS.has(p)).length;
      const whole = found === letters && found > 0;
      let score = strong || (whole && letters > 1) ? found + numeral * 0.5 : 0;
      if (score > 0 && whole) score += 0.25;
      const short = initials(name);
      if (score === 0 && short.length >= 2 && capitals.has(short)) {
        score = 1;
        at.push(tokens.indexOf(short));
      }
      if (score > (best?.score ?? 0)) best = { id: thing.id, score, at };
    }
    return best ? [best] : [];
  });
}

/** Everyday words that also appear in titles of courses. */
const COMMON = new Set(
  `analisis proyecto proyectos trabajo practicas programa curso plan estudios
  gestion documentacion norma normas credito lengua idioma idiomas ingles
  semestre universidad calidad seguridad internacional general`
    .trim()
    .split(/\s+/),
);

function cityNames(names: readonly string[]): string[] {
  const own = new Set(names.flatMap(words));
  return CITIES.filter((c) => c.some((n) => own.has(n))).flat();
}

export function entitiesIn(text: string, names: Names): Entities {
  const tokens = words(text);
  const capitals = new Set(
    // Everything in capitals says nothing about any word.
    text === text.toUpperCase()
      ? []
      : (text.match(/\b[A-ZÁÉÍÓÚÑ]{2,5}\b/g) ?? []).map((w) => w.toLowerCase()),
  );
  const places = names.destinations.map((d) => ({
    ...d,
    names: [...d.names, ...cityNames(d.names)],
  }));
  const destinationHits = find(tokens, capitals, places, COMMON).sort(
    (a, b) => (a.at[0] ?? 0) - (b.at[0] ?? 0),
  );
  const courseHits = find(tokens, capitals, names.courses, COMMON).filter(
    // The words of a destination are not also those of a course.
    (hit) =>
      !destinationHits.some((d) => hit.at.every((i) => d.at.includes(i))),
  );

  // «Redes» fits «Redes I» and «Redes II»: both stay, and Erasmo asks. But
  // when each has a word of its own the question names several things.
  const top = Math.max(0, ...courseHits.map((h) => h.score));
  const courses = courseHits.filter((h) => h.score === top);

  // Two universities of one city share a word: keep the best of each word.
  const destinations = destinationHits.filter(
    (h) =>
      !destinationHits.some(
        (o) =>
          o.id !== h.id &&
          o.score > h.score &&
          h.at.every((i) => o.at.includes(i)),
      ),
  );
  const taken = new Set([...courses, ...destinations].flatMap((h) => h.at));
  return {
    courses: courses.map((h) => h.id),
    destinations: destinations.map((h) => h.id),
    rest: tokens.filter((_, i) => !taken.has(i)),
  };
}

/** A city this file knows that is none of the student's destinations. */
export function namesOtherCity(text: string, names: Names): boolean {
  const typed = new Set(words(text));
  const own = new Set(
    names.destinations.flatMap((d) => [
      ...d.names.flatMap(words),
      ...cityNames(d.names),
    ]),
  );
  return CITIES.some((c) => c.some((n) => typed.has(n) && !own.has(n)));
}
