/**
 * Languages are free text in the guides and in the profile: «English»,
 * «Inglés B2», «Deutsch». This recognises the same one by any of its names.
 */

const plain = (text: string) =>
  text.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().trim();

/** Languages the names are looked up in, besides each one's own name. */
const NAMED_IN = ["es", "en", "fr", "de", "it", "pt"];

let known: Map<string, string> | undefined;

/** Code of each language name of one word; those of several are not guessed. */
function names(): Map<string, string> {
  if (known) return known;
  known = new Map([
    ["castellano", "es"],
    ["castilian", "es"],
  ]);
  const letters = [..."abcdefghijklmnopqrstuvwxyz"];
  const codes = letters
    .flatMap((a) => letters.map((b) => a + b))
    // One code for each language: «ji» is an old one of «yi».
    .filter((code) => Intl.getCanonicalLocales(code)[0] === code);
  const add = (locale: string, of: readonly string[]) => {
    const display = new Intl.DisplayNames(locale, {
      type: "language",
      fallback: "none",
    });
    for (const code of of) {
      const name = plain(display.of(code) ?? "");
      if (/^\p{L}+$/u.test(name) && !known?.has(name)) known?.set(name, code);
    }
  };
  for (const locale of NAMED_IN) add(locale, codes);
  for (const code of codes)
    if (Intl.DisplayNames.supportedLocalesOf(code).length) add(code, [code]);
  return known;
}

/** Words around a language that do not name another: «B2», «nivel», «y». */
const FILLER =
  /^(?:[abc][12]|nivel|level|y|e|o|and|or|idiomas?|languages?|lengua|materna|nativ[oa]|native|bilingue|bilingual)$/;

/**
 * Codes that, alone, are read as a language and not as a country: «SE» may be
 * Sweden and not Northern Sami, so the others confirm a match but never deny it.
 */
const CLEAR_CODES = new Set(
  "es en fr de it pt nl pl sv da fi cs hu ro el".split(" "),
);

/**
 * The languages a text names. With a word that is not understood, which may
 * be a «not», it names none; `complete` is whether it can also deny a match.
 */
function read(value: string): { codes: Set<string>; complete: boolean } {
  const text = plain(value);
  const codes = new Set<string>();
  // A bare code counts only alone: «no» or «es» are also words.
  if (/^[a-z]{2}$/.test(text) && [...names().values()].includes(text))
    return { codes: codes.add(text), complete: CLEAR_CODES.has(text) };
  for (const word of text.split(/[^\p{L}\p{N}]+/u)) {
    if (!word || FILLER.test(word)) continue;
    const code = /^(?:ingl|engl)/.test(word) ? "en" : names().get(word);
    if (!code) return { codes: new Set(), complete: false };
    codes.add(code);
  }
  return { codes, complete: codes.size > 0 };
}

export const isEnglish = (value: string) => read(value).codes.has("en");

/**
 * Whether one of the languages of a guide is one of the student's; null when
 * there is no match and a name of either side is not understood.
 */
export function sharesLanguage(
  guide: readonly string[],
  own: readonly string[],
): boolean | null {
  const [theirs, mine] = [guide.map(read), own.map(read)];
  const spoken = new Set(mine.flatMap((l) => [...l.codes]));
  const same = new Set(own.map(plain));
  if (
    guide.some((l) => same.has(plain(l))) ||
    theirs.some((l) => [...l.codes].some((code) => spoken.has(code)))
  )
    return true;
  return [...theirs, ...mine].every((l) => l.complete) ? false : null;
}
