/**
 * Languages are free text in the guides and in the profile: «English»,
 * «Inglés B2», «Deutsch». This recognises the same one by any of its names.
 */

const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** Languages the names are looked up in, besides each one's own name. */
const NAMED_IN = "es en fr de it pt ro hr et fi cs pl sv nl da hu".split(" ");

/** Names in use that the tables of each language do not have. */
const ALSO_NAMED: readonly [code: string, names: string][] = [
  ["es", "castellano castilian"],
  ["en", "inglesa anglaise englische"],
  ["de", "deutsche"],
  ["ca", "valenciano valencian valencia valencien"],
  ["nl", "flamenco flemish vlaams flamand flamisch"],
  ["zh", "mandarin putonghua"],
  ["fa", "farsi"],
];

/**
 * The written forms of one language (macrolanguages of ISO 639-3): whoever
 * speaks it is not told that one of them is another language.
 */
const VARIANT_OF: Readonly<Record<string, string>> = {
  nb: "no",
  nn: "no",
  bs: "hbs",
  hr: "hbs",
  sr: "hbs",
};

let known: Map<string, string> | undefined;

/** Code of each language name of one word; those of several are not guessed. */
function names(): Map<string, string> {
  if (known) return known;
  known = new Map(
    ALSO_NAMED.flatMap(([code, all]) =>
      all.split(" ").map((name): [string, string] => [name, code]),
    ),
  );
  const letters = [..."abcdefghijklmnopqrstuvwxyz"];
  const codes = letters
    .flatMap((a) => letters.map((b) => a + b))
    // Not the old codes of a language that has another one: «mo» is «ro».
    .filter((code) => Intl.getCanonicalLocales(code)[0] === code);
  const add = (locale: string, of: readonly string[]) => {
    const display = new Intl.DisplayNames(locale, {
      type: "language",
      fallback: "none",
    });
    for (const code of of) {
      const name = plain(display.of(code) ?? "");
      // Two letters are read as a code: «Yi» is also a language in German.
      if (!/^\p{L}+$/u.test(name) || /^[a-z]{2}$/.test(name)) continue;
      if (!known?.has(name)) known?.set(name, code);
    }
  };
  for (const locale of NAMED_IN) add(locale, codes);
  for (const code of codes)
    if (Intl.DisplayNames.supportedLocalesOf(code).length) add(code, [code]);
  return known;
}

/** Words around a language that do not name another: «B2», «nivel», «y». */
const FILLER =
  /^(?:[abc][12]|nivel|level|y|e|o|and|or|idiomas?|languages?|lengua|lingua|langue|sprache|limba|jezyk|jazyk|materna|nativ[oa]|native|grupo|bilingue|bilingual|tecnico|uk|only|[1-9]\d{0,2}%?|%)$/;

/**
 * Codes read as a language when they are alone. The rest are also those of a
 * country with another one: «SE» is Sweden and Northern Sami.
 */
const CODES = new Map(
  "es:spa en:eng fr:fra:fre de:deu:ger it:ita pt:por nl:nld:dut pl:pol sv:swe da:dan fi:fin cs:ces:cze hu:hun ro:ron:rum el:ell:gre"
    .split(" ")
    .flatMap((all) => all.split(":").map((code) => [code, all.slice(0, 2)])),
);

/** What may stand between two words; an «?» is not one, so it is not read. */
const BETWEEN = /[\s,.;:/|()+&*–—-]+/;

/**
 * The languages a text names, or null when any part of it is not understood:
 * it may be a «not», a «maybe» or something that is no language at all.
 */
function read(value: string): Set<string> | null {
  const words = plain(value).split(BETWEEN).filter(Boolean);
  // Only codes: «EN», «ENG/GER».
  const alone = words.flatMap((word) => CODES.get(word) ?? []);
  if (words.length > 0 && alone.length === words.length) return new Set(alone);
  const codes = new Set<string>();
  const repeated: string[] = [];
  for (const word of words) {
    if (FILLER.test(word)) continue;
    const named = names().get(word);
    const code = CODES.get(word);
    if (named) codes.add(named);
    else if (code) repeated.push(code);
    else return null;
  }
  // Beside words a code is one only if it repeats the language: «Inglés (EN)».
  if (!repeated.every((code) => codes.has(code))) return null;
  // «Norwegian Bokmål» is one language, named by its form.
  for (const code of [...codes]) codes.delete(VARIANT_OF[code] ?? "");
  return codes.size > 0 ? codes : null;
}

/** Null between two forms of a language: it is not known if one is enough. */
function same(left: string, right: string): boolean | null {
  const [a, b] = [VARIANT_OF[left], VARIANT_OF[right]];
  if (left === right || a === right || b === left) return true;
  return a !== undefined && a === b ? null : false;
}

/**
 * Whether one of the languages of a guide is one of the student's; null when
 * it is not known, which is neither a «yes» nor a «no».
 */
export function sharesLanguage(
  guide: readonly string[],
  own: readonly string[],
): boolean | null {
  const [theirs, mine] = [guide.map(read), own.map(read)];
  const spoken = mine.flatMap((codes) => [...(codes ?? [])]);
  const pairs = theirs.flatMap((codes) =>
    [...(codes ?? [])].flatMap((code) => spoken.map((c) => same(code, c))),
  );
  if (pairs.includes(true)) return true;
  const known = [theirs, mine].every((l) => l.length > 0 && !l.includes(null));
  return known && !pairs.includes(null) ? false : null;
}

/** Whether something is taught in English, or null when it is not known. */
export const taughtInEnglish = (guide: readonly string[]) =>
  sharesLanguage(guide, ["en"]);

let spanish: Intl.DisplayNames | undefined;

/**
 * The languages of a guide in Spanish, for a sentence: «Norwegian» is
 * «noruego». A text that is not understood whole stays as the guide has it.
 */
export function languageNames(guide: readonly string[]): string {
  spanish ??= new Intl.DisplayNames("es", { type: "language" });
  const names = guide.flatMap((value) => {
    const codes = read(value);
    return codes
      ? [...codes].map((code) => spanish?.of(code) ?? value)
      : [value.trim()];
  });
  return [...new Set(names)].join(", ");
}
