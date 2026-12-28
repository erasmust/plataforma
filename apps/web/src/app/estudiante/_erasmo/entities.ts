import { cityNames, cityOf } from "./cities";
import { distance, familiar, slip, typoLimit, words } from "./language";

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
  /** Every one it names; more than one and Erasmo asks which. */
  courses: string[];
  /** In the order of the question; «Bolonia o Brno» names two. */
  destinations: string[];
  /** Only alike, or another number of the subject: to be asked, not taken. */
  maybe: { courses: string[]; destinations: string[] };
  /** Destinations it leaves out: «no quiero ir a Brno». */
  against: string[];
  /** A city that is none of the student's destinations. */
  elsewhere: string | null;
  /** It names something that is neither a course nor a destination of theirs. */
  stranger: boolean;
  /** The question without those names, so that they do not count as intents. */
  rest: string[];
};

const EMPTY = new Set(
  `de del la el los las y e en a o u para por con un una al the of and in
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

function distinctive(name: string): string[] {
  const all = words(name).map(roman);
  // Last it is a number, «Redes I»; between words it is the «y» of Catalan.
  const kept = all.filter(
    (w, n) => !EMPTY.has(w) && (w !== "i" || n === all.length - 1),
  );
  return kept.length > 0 ? kept : all;
}

type Match = "same" | "alike";

/**
 * Whether a word is that of a name. «Macroeconomía» is as close to
 * «Microeconomía» as a typo: whatever is only alike has to be asked about.
 */
function sameWord(typed: string, word: string, proper: boolean): Match | null {
  if (roman(typed) === word) return "same";
  if (typed.length < 4 || familiar(typed)) return null;
  if (!proper) {
    const long = typed.length >= 5 && word.length >= 5;
    if (long && (typed === `${word}s` || word === `${typed}s`)) return "same";
    if (long && word === `${typed}es`) return "same";
    // «estadis» is cut short; «micro» may be another word.
    if (long && word.startsWith(typed))
      return /[aeo]$/.test(typed) ? "alike" : "same";
    if (slip(typed, word)) return "same";
  }
  if (typed.length >= 5 && word.startsWith(typed)) return "alike";
  const limit =
    proper && word.length >= 4 ? Math.max(1, typoLimit(word)) : typoLimit(word);
  return limit > 0 && distance(typed, word, limit) <= limit ? "alike" : null;
}

/** «SO» for «Sistemas Operativos», only when written in capitals. */
function initials(name: string): string {
  return distinctive(name)
    .filter((w) => !NUMERALS.has(w))
    .map((w) => w[0])
    .join("");
}

type Hit = { id: string; score: number; at: number[]; sure: boolean };

/** Between the words of a title, they do not start something else. */
const OF = new Set("de del d la el los las of".split(" "));
/** After one of these comes a course, a city or an everyday word. */
const BEFORE_NAME = new Set(
  "en de del a al con para por y e o u ni entre sobre desde hacia in".split(
    " ",
  ),
);
const AFTER_NAME = new Set("es esta sale aparece encaja no en".split(" "));
/** Initials that are not those of a course or a university. */
const EVERYDAY_INITIALS = new Set("pdf ects ola la no ok".split(" "));
const PERIOD = /^(cuatri\w*|semestres?|creditos?|ects|cursos?)$/;

function find(
  tokens: readonly string[],
  capitals: ReadonlySet<string>,
  things: readonly Named[],
  proper: boolean,
): Hit[] {
  return things.flatMap((thing) => {
    let best: Hit | null = null;
    for (const name of thing.names) {
      const parts = distinctive(name);
      const at: number[] = [];
      let found = 0;
      let numeral = 0;
      let strong = false;
      let sure = true;
      for (const part of parts) {
        const free = (match: Match) =>
          tokens.findIndex(
            (t, n) => !at.includes(n) && sameWord(t, part, proper) === match,
          );
        const same = free("same");
        const i = same < 0 ? free("alike") : same;
        if (i < 0) continue;
        if (same < 0) sure = false;
        at.push(i);
        if (NUMERALS.has(part)) numeral = 1;
        else {
          found += 1;
          // A word of everyday questions does not name anything on its own.
          if (part.length > 2 && !(proper ? KIND : COMMON).has(part))
            strong = true;
        }
      }
      const letters = parts.filter((p) => !NUMERALS.has(p)).length;
      const whole = found === letters && found > 0;
      let score = strong || (whole && letters > 1) ? found + numeral * 0.5 : 0;
      if (score > 0 && whole) score += 0.25;
      // «Estadística 1» is not «Estadística II».
      const next = Math.max(-1, ...at) + 1;
      if (
        !proper &&
        numeral === 0 &&
        NUMERALS.has(roman(tokens[next] ?? "")) &&
        !PERIOD.test(tokens[next + 1] ?? "")
      ) {
        sure = false;
        at.push(next);
      }
      const short = initials(name);
      if (score === 0 && short.length >= 2 && capitals.has(short)) {
        score = 1;
        sure = true;
        at.push(tokens.indexOf(short));
      }
      const better = !best || (sure === best.sure ? score > best.score : sure);
      if (score > 0 && better) best = { id: thing.id, score, at, sure };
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

/** What universities are of, which does not say which one it is. */
const KIND = new Set(
  `${[...COMMON].join(" ")} ciencia ciencias aplicada aplicadas economia
  economicas tecnologia tecnica tecnico tecnologica medicina derecho artes arte
  negocios nacional estatal libre nueva ingenieria arquitectura musica escuela
  superior instituto science sciences applied technology business economics
  arts school institute college state medical free new degli studi`
    .trim()
    .split(/\s+/),
);

const inside = (a: Hit, b: Hit) => a.at.every((i) => b.at.includes(i));
const touches = (a: Hit, b: Hit) => a.at.some((i) => b.at.includes(i));

/** Without those that are only part of another that says more. */
const strongest = (hits: readonly Hit[]): Hit[] =>
  hits.filter(
    (h) =>
      !hits.some(
        (o) =>
          o.id !== h.id &&
          (o.sure === h.sure
            ? o.score > h.score && touches(h, o)
            : o.sure && touches(h, o)),
      ),
  );

/** What comes before a destination that is being ruled out. */
const AGAINST =
  /\b(no (me )?(quiero|quisiera|interesa|gusta|convence|voy|ire|iria|sea)( \w+)?( ir| irme| nada)?( a| en| con| de)?|menos|excepto|salvo|sin contar|descart\w+( a)?|en vez de|en lugar de|quitando)( a| en)?$/;
/** Or after it: «Bolonia no me convence». */
const AGAINST_AFTER =
  /^(no (me )?(convence|gusta|interesa|la quiero|lo quiero)|descartad[oa])\b/;
const JOINED = /^((y|e|o|u|ni|i|en|a) ?)+$/;

export function entitiesIn(text: string, names: Names): Entities {
  const tokens = words(text);
  // Everything in capitals says nothing about any word.
  const loud = text === text.toUpperCase();
  const written = loud ? [] : (text.match(/[\p{L}\p{N}]+/gu) ?? []);
  const capitals = new Set(
    written
      .filter((w) => /^[A-ZÁÉÍÓÚÑ]{2,5}$/.test(w))
      .map((w) => w.toLowerCase()),
  );
  const places = names.destinations.map((d) => ({
    ...d,
    names: [...d.names, ...cityNames(d.names)],
  }));
  const own = new Set(places.flatMap((p) => p.names.flatMap(words)));
  const cityAt = (i: number) => {
    const word = tokens[i] ?? "";
    // «Roma» on its own, but not the «Milán» of a title of theirs.
    return own.has(word) ? undefined : cityOf(word);
  };
  const isCity = (hit: Hit) => !hit.sure && hit.at.some((i) => cityAt(i));

  const destinationHits = strongest(
    find(tokens, capitals, places, true).filter((h) => !isCity(h)),
  ).sort((a, b) => (a.at[0] ?? 0) - (b.at[0] ?? 0));
  const courseHits = strongest(
    find(tokens, capitals, names.courses, false).filter(
      // The words of a destination are not also those of a course.
      (hit) =>
        !isCity(hit) &&
        !destinationHits.some((d) => (d.sure || !hit.sure) && inside(hit, d)),
    ),
  );
  const guessed = destinationHits.filter(
    (d) => d.sure || !courseHits.some((c) => c.sure && touches(c, d)),
  );

  const taken = new Set([...courseHits, ...guessed].flatMap((h) => h.at));
  const unknown = (i: number) => {
    const word = tokens[i];
    return (
      word !== undefined &&
      !taken.has(i) &&
      !/^\d+$/.test(word) &&
      !cityAt(i) &&
      !familiar(word)
    );
  };
  // «Sistemas Distribuidos» is not «Sistemas Operativos».
  const beside = new Set<number>();
  for (const hit of courseHits)
    for (const step of [1, -1]) {
      let i = step > 0 ? Math.max(...hit.at) + 1 : Math.min(...hit.at) - 1;
      while (OF.has(tokens[i] ?? "")) i += step;
      if (!unknown(i)) continue;
      hit.sure = false;
      beside.add(i);
    }

  const named = new Set(
    written
      .slice(1)
      .filter((w) => /^\p{Lu}\p{Ll}/u.test(w))
      .flatMap(words),
  );
  const initialled = [...capitals].some(
    (word) =>
      !EVERYDAY_INITIALS.has(word) &&
      tokens.some((t, i) => t === word && !taken.has(i) && !cityAt(i)),
  );
  const stranger =
    initialled ||
    tokens.some(
      (word, i) =>
        !beside.has(i) &&
        unknown(i) &&
        (named.has(word) ||
          BEFORE_NAME.has(tokens[i - 1] ?? "") ||
          // «¿Por qué cálculo es condicional?»
          AFTER_NAME.has(tokens[i + 1] ?? "")),
    );
  const cities = tokens.flatMap((_, i) =>
    taken.has(i) || beside.has(i) ? [] : (cityAt(i) ?? []),
  );

  const against: Hit[] = [];
  for (const [n, h] of guessed.entries()) {
    const start = Math.min(...h.at);
    const before = guessed[n - 1];
    // «Menos Bolonia y Brno» leaves out both.
    const joined =
      before !== undefined &&
      against.includes(before) &&
      JOINED.test(tokens.slice(Math.max(...before.at) + 1, start).join(" "));
    const after = tokens.slice(Math.max(...h.at) + 1).join(" ");
    if (
      joined ||
      AGAINST.test(tokens.slice(0, start).join(" ")) ||
      AGAINST_AFTER.test(after)
    )
      against.push(h);
  }
  const kept = guessed.filter((h) => !against.includes(h));
  const ids = (hits: readonly Hit[], sure: boolean) =>
    hits.filter((h) => h.sure === sure).map((h) => h.id);
  return {
    courses: ids(courseHits, true),
    destinations: ids(kept, true),
    maybe: { courses: ids(courseHits, false), destinations: ids(kept, false) },
    against: against.map((h) => h.id),
    elsewhere: cities[0] ?? null,
    stranger,
    rest: tokens.filter((_, i) => !taken.has(i) && !cityAt(i)),
  };
}
