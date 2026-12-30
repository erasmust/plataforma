import { normalizeText } from "../shell/commands";
import { cityNames, cityOf } from "./cities";
import {
  corrected,
  distance,
  familiar,
  plainAfterTitle,
  SUBJECTS,
  slip,
  typoLimit,
  words,
} from "./language";

/**
 * Which of the student's courses and destinations a question names. The names
 * come from their own data, never from a list written here.
 */

export type Named = {
  id: string;
  /** Title, code and other names it answers to. */
  names: string[];
};
export type Names = {
  courses: Named[];
  destinations: Named[];
  /** Titles of the destination courses that their analyses propose. */
  theirs?: readonly string[];
};

export type Entities = {
  /** Every one it names; more than one and Erasmo asks which. */
  courses: string[];
  /** In the order of the question; «Bolonia o Brno» names two. */
  destinations: string[];
  /** Only alike, or another number of the subject: to be asked, not taken. */
  maybe: { courses: string[]; destinations: string[] };
  /** The course is not written in full, so it could be another one. */
  loose: boolean;
  /** Destinations it leaves out: «no quiero ir a Brno». */
  against: string[];
  /** A course of a destination, by its whole title: never one of their own. */
  theirs: string | null;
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

type Hit = {
  id: string;
  score: number;
  at: number[];
  sure: boolean;
  /** Written with every word of its name. */
  full: boolean;
};

/** What joins a title with the word that tells it apart. */
const LINK = new Set("de del d la el los las of para en y e a".split(" "));
/** Between the words of a title, they do not start something else. */
const OF = new Set("de del d la el los las of".split(" "));
/** After «Redes de…», what does not make it another subject. */
const AFTER_OF = new Set(
  `origen destino aqui alli alla ahi primer primero segundo tercer tercero
  cuarto ultimo curso grado carrera plan universidad facultad escuela mis este
  esta ese esa ano semestre cuatrimestre creditos ects que cual cuantos cuantas
  los las uno verdad momento nuevo`
    .trim()
    .split(/\s+/),
);
/** «Seguridad de Redes» is another subject; «guía de Redes» is not. */
const BEFORE_OF = new Set(
  `seguridad gestion proyecto proyectos calidad practicas datos informacion
  problemas historia`
    .trim()
    .split(/\s+/),
);
/** What is asked about a place: next to it goes the name of the place. */
const ABOUT_PLACE =
  /^(plazos?|fechas?|guias?|creditos?|ects|dudas|encajan?|analisis|propuesta|compara|comparar|condicionales|recomendadas)$/;
/** After one of these comes a course, a city or an everyday word. */
const BEFORE_NAME = new Set(
  "en de del a al con para por y e o u ni entre sobre desde hacia in tiene tienen vale valen son".split(
    " ",
  ),
);
const AFTER_NAME = new Set(
  "es esta sale aparece encaja no en tiene vale son".split(" "),
);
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
      let full = false;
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
      full = whole && (numeral === 1 || letters === parts.length);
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
        full = true;
        at.push(tokens.indexOf(short));
      }
      const better = !best || (sure === best.sure ? score > best.score : sure);
      if (score > 0 && better) best = { id: thing.id, score, at, sure, full };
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

/** What kind of university it is, in the languages they are named in. */
const CLASSES: readonly RegExp[] = [
  /^pol[iy]te[ck]h?n/,
  /^(tecnic|technic|technisch|tekni|tehni|technolog|tecnolog)/,
  /^[ck]ath?ol/,
  /^(nov[aoy]|nuev[ao]|neue|new)$/,
  /^(libre|libera|livre|freie?|free|vrije)$/,
  /^autonom/,
  /^medi[czk]/,
  /^(e[ck]onom|wirtschaft)/,
  /^(aplicad|applied|angewandt)/,
  /^(artes?|arts|kunst|bellas)$/,
  /^(estatal|statale|state)$/,
  /^(negocios|business)$/,
];
const classOf = (word: string) => CLASSES.findIndex((c) => c.test(word));
const UNIVERSITY = /^(universi[a-z]*|univerz[a-z]*|uniwersytet)$/;
const spelled = (text: string) =>
  ` ${words(text)
    .map((w) => (UNIVERSITY.test(w) ? "universidad" : w))
    .filter((w) => !OF.has(w))
    .join(" ")} `;

/**
 * Several of theirs in one city: only its whole name says which. «Lisboa»
 * alone leaves every one of them to be asked about.
 */
function apart(
  hits: readonly Hit[],
  text: string,
  places: readonly Named[],
): Hit[] {
  const key = (h: Hit) => [...h.at].sort().join();
  const said = spelled(text);
  const whole = (h: Hit) =>
    places
      .find((p) => p.id === h.id)
      ?.names.some((n) => words(n).length > 1 && said.includes(spelled(n)));
  return hits.flatMap((h) => {
    const same = hits.filter((o) => o.sure && h.sure && key(o) === key(h));
    if (same.length < 2) return [h];
    const [only, second] = same.filter(whole);
    if (only && !second) return only.id === h.id ? [h] : [];
    return [{ ...h, sure: false, score: 1 }];
  });
}

/**
 * «Reti di Calcolatori»: a course of a destination, only by its whole title
 * and with nothing next to it that could make it another one.
 */
function titled(
  tokens: readonly string[],
  titles: readonly string[],
  strange: (i: number) => boolean,
): { title: string; at: number[] } | null {
  let best: { title: string; at: number[] } | null = null;
  for (const title of titles) {
    const parts = distinctive(title);
    if (parts.every((p) => familiar(p) || COMMON.has(p))) continue;
    const at: number[] = [];
    for (const part of parts) {
      const i = tokens.findIndex(
        (t, n) => !at.includes(n) && sameWord(t, part, false) === "same",
      );
      if (i >= 0) at.push(i);
    }
    if (at.length < parts.length) continue;
    const start = Math.min(...at);
    const end = Math.max(...at);
    const within = tokens.slice(start, end + 1);
    if (
      within.some(
        (t, i) =>
          !at.includes(start + i) && !LINK.has(t) && t !== "di" && t !== "and",
      )
    )
      continue;
    let next = end + 1;
    while (OF.has(tokens[next] ?? "")) next++;
    const after = tokens[next] ?? "";
    if (
      NUMERALS.has(roman(after)) ||
      SUBJECTS.has(after) ||
      strange(next) ||
      strange(start - 1)
    )
      continue;
    const span = within.map((_, i) => start + i);
    if (!best || span.length > best.at.length) best = { title, at: span };
  }
  return best;
}

/** What comes before a destination that is being ruled out. */
const AGAINST =
  /\b(no (me )?(quiero|quisiera|interesa|gusta|convence|voy|ire|iria|sea)( \w+)?( ir| irme| nada)?( a| en| con| de)?|menos|excepto|salvo|sin contar|descart\w+( a)?|en vez de|en lugar de|quitando|fuera de|aparte de|ademas de|que no sean?)( a| en)?$/;
/** Or after it: «Bolonia no me convence». */
const AGAINST_AFTER =
  /^(no (me )?(convence|gusta|interesa|la quiero|lo quiero)|descartad[oa])\b/;
/** «Ni Bolonia ni Brno», but not «¿no encaja ni en Bolonia ni en Brno?». */
const NEITHER =
  /^((y|pero|pues|entonces|vale) )*(no (me )?(quiero|quisiera|interesan?|gustan?|convencen?|voy|ire|iria)( ir| irme)?( a| en)? )?ni( a| en| con| de)?$/;
/** «Cambio Bolonia por Brno»: the first one goes out. */
const SWAP = /\b(cambi\w+|sustitu\w+|reemplaz\w+)( \w+){0,2}$/;
/** «Bolonia no, Brno» and «Brno, no Bolonia», read with their commas. */
const ruledOut = (flat: string, word: string, among: boolean) =>
  !/\bpor que\b/.test(flat) &&
  (new RegExp(`\\b${word}\\s+no\\s*[,;.:]`).test(flat) ||
    new RegExp(`(^|[,;.:]|\\b[ye])\\s*no\\s+((a|en|de)\\s+)?${word}\\b`).test(
      flat,
    ) ||
    (among && new RegExp(`\\bno\\s+(a|en)\\s+${word}\\b`).test(flat)));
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
    apart(
      find(tokens, capitals, places, true).filter((h) => !isCity(h)),
      text,
      names.destinations,
    ),
  ).sort((a, b) => (a.at[0] ?? 0) - (b.at[0] ?? 0));
  const ownHits = strongest(
    find(tokens, capitals, names.courses, false).filter(
      // The words of a destination are not also those of a course.
      (hit) =>
        !isCity(hit) &&
        !destinationHits.some((d) => (d.sure || !hit.sure) && inside(hit, d)),
    ),
  );
  const whole = titled(
    tokens,
    names.theirs ?? [],
    (i) =>
      tokens[i] !== undefined &&
      !own.has(tokens[i] ?? "") &&
      !cityAt(i) &&
      !familiar(tokens[i] ?? "") &&
      !ownHits.some((h) => h.sure && h.at.includes(i)),
  );
  // The same title in both universities is that of the student.
  const theirs =
    whole &&
    !ownHits.some(
      (h) =>
        h.sure &&
        whole.at.every((i) => h.at.includes(i) || LINK.has(tokens[i] ?? "")),
    )
      ? whole
      : null;
  const free = (h: Hit) => !theirs?.at.some((i) => h.at.includes(i));
  const courseHits = ownHits.filter(free);
  const guessed = destinationHits.filter(
    (d) =>
      free(d) && (d.sure || !courseHits.some((c) => c.sure && touches(c, d))),
  );

  const taken = new Set([
    ...[...courseHits, ...guessed].flatMap((h) => h.at),
    ...(theirs?.at ?? []),
  ]);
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
  const beside = new Set<number>();
  const doubt = (hit: Hit, i: number) => {
    hit.sure = false;
    beside.add(i);
  };
  // «Sistemas Distribuidos» and «Sistemas de información» are not «Sistemas
  // Operativos»: next to a title, any word that says which subject it is.
  for (const hit of courseHits) {
    const direct = Math.max(...hit.at) + 1;
    let i = direct;
    while (LINK.has(tokens[i] ?? "")) i++;
    const after = tokens[i] ?? "";
    const through = i > direct && OF.has(tokens[i - 1] ?? "");
    if (
      after !== "" &&
      !taken.has(i) &&
      !cityAt(i) &&
      (SUBJECTS.has(after) ||
        ((i === direct || through) &&
          !/^\d/.test(after) &&
          !plainAfterTitle(after)) ||
        (through &&
          OF.has(tokens[direct] ?? "") &&
          /^[a-z]{3,}$/.test(after) &&
          !AFTER_OF.has(after)))
    )
      doubt(hit, i);
    const near = Math.min(...hit.at) - 1;
    let j = near;
    while (OF.has(tokens[j] ?? "") || (j < near && tokens[j] === "a")) j--;
    const before = tokens[j] ?? "";
    if (
      unknown(j) ||
      (j < near &&
        !taken.has(j) &&
        (BEFORE_OF.has(before) ||
          // «Qué encaja con Análisis de Redes», but «el análisis de Redes».
          (before === "analisis" &&
            /^(con|de|por)$/.test(tokens[j - 1] ?? ""))))
    )
      doubt(hit, j);
  }

  // «Historia económica de España» is not «Historia de España».
  for (const hit of courseHits)
    for (let i = Math.min(...hit.at) + 1; i < Math.max(...hit.at); i++)
      if (
        !taken.has(i) &&
        !cityAt(i) &&
        (SUBJECTS.has(tokens[i] ?? "") || !plainAfterTitle(tokens[i] ?? ""))
      )
        doubt(hit, i);

  const flat = normalizeText(text);
  /** Unknown, and not a typo of a word of the rules either. */
  const odd = (i: number) =>
    unknown(i) && corrected(tokens[i] ?? "") === tokens[i];
  /** «Louvain-la-Neuve» is not Lovaina. */
  const compound = (i: number) =>
    new RegExp(`\\b${tokens[i]}-[a-z]`).test(flat) ||
    (/^(la|le|am|an|sur|upon)$/.test(tokens[i + 1] ?? "") &&
      (odd(i + 2) || odd(i + 3)));
  // «La Católica de Lisboa» is not the «Universidade de Lisboa».
  for (const hit of guessed) {
    if (!hit.sure) continue;
    const mine = new Set(
      (names.destinations.find((d) => d.id === hit.id)?.names ?? [])
        .flatMap(words)
        .map(classOf),
    );
    const strange = (i: number) => {
      const kind = classOf(tokens[i] ?? "");
      return !taken.has(i) && kind >= 0 && !mine.has(kind);
    };
    const end = Math.max(...hit.at);
    const near = Math.min(...hit.at) - 1;
    let i = near;
    while (OF.has(tokens[i] ?? "")) i--;
    if (strange(i) || (i < near && odd(i))) doubt(hit, i);
    // «UCL Lovaina» is not «KU Leuven».
    const short = tokens[near] ?? "";
    if (
      /^[a-z]{2,4}$/.test(short) &&
      !taken.has(near) &&
      !plainAfterTitle(short) &&
      !names.destinations.some(
        (d) => d.id === hit.id && d.names.flatMap(words).includes(short),
      )
    )
      doubt(hit, near);
    if (strange(end + 1)) doubt(hit, end + 1);
    if (hit.at.length === 1 && compound(end)) hit.sure = false;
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
  const about = tokens.some((word) => ABOUT_PLACE.test(word));
  const stranger =
    initialled ||
    tokens.some((_, i) => !taken.has(i) && cityAt(i) && compound(i)) ||
    // «Créditos de alemán»: a subject, though an everyday word.
    tokens.some(
      (word, i) =>
        SUBJECTS.has(word) &&
        !taken.has(i) &&
        !beside.has(i) &&
        /^(de|con)$/.test(tokens[i - 1] ?? "") &&
        /^(creditos|ects|guia|encaja|equivale)$/.test(tokens[i - 2] ?? ""),
    ) ||
    // «Plazos Villach», without anything before the name.
    (about &&
      tokens.length <= 5 &&
      tokens.some(
        (_, i) =>
          !beside.has(i) &&
          odd(i) &&
          (i === tokens.length - 1 ||
            i === 0 ||
            ABOUT_PLACE.test(tokens[i - 1] ?? "")),
      )) ||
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
    taken.has(i) || beside.has(i) || compound(i) ? [] : (cityAt(i) ?? []),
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
    const lead = tokens.slice(0, start).join(" ");
    const next = guessed[n + 1];
    const swapped =
      next !== undefined &&
      SWAP.test(lead) &&
      /^por( (la|el))?$/.test(
        tokens
          .slice(Math.max(...h.at) + 1, Math.min(...next.at))
          .filter((w) => !EMPTY.has(w) || w === "por")
          .join(" "),
      );
    if (
      joined ||
      swapped ||
      NEITHER.test(lead) ||
      ruledOut(flat, tokens[start] ?? "", guessed.length > 1) ||
      AGAINST.test(lead) ||
      AGAINST_AFTER.test(after)
    )
      against.push(h);
  }
  // Without commas, «Bolonia no Brno» may leave out either.
  if (against.length === 0)
    for (const [n, h] of guessed.entries()) {
      const next = guessed[n + 1];
      if (
        next &&
        tokens.slice(Math.max(...h.at) + 1, Math.min(...next.at)).join(" ") ===
          "no"
      ) {
        h.sure = false;
        next.sure = false;
      }
    }
  const kept = guessed.filter((h) => !against.includes(h));
  const ids = (hits: readonly Hit[], sure: boolean) =>
    hits.filter((h) => h.sure === sure).map((h) => h.id);
  return {
    courses: ids(courseHits, true),
    destinations: ids(kept, true),
    maybe: { courses: ids(courseHits, false), destinations: ids(kept, false) },
    loose: courseHits.some((h) => h.sure && !h.full),
    against: against.map((h) => h.id),
    theirs: theirs?.title ?? null,
    // «Mi universidad de Madrid» is where they come from, not a destination.
    elsewhere:
      cities.find(
        (city) =>
          !new RegExp(
            `\\bmi (uni|universidad|facultad|escuela|campus) (de|en) ${normalizeText(city)}\\b`,
          ).test(flat),
      ) ?? null,
    stranger,
    rest: tokens.filter(
      (_, i) => !taken.has(i) && !beside.has(i) && !cityAt(i),
    ),
  };
}
