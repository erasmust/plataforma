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
    ["inglesa", "en"],
  ]);
  const letters = [..."abcdefghijklmnopqrstuvwxyz"];
  const codes = letters.flatMap((a) => letters.map((b) => a + b));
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
  /^(?:[abc][12]|nivel|level|y|e|o|and|or|idiomas?|languages?|lengua|materna|nativ[oa]|native|bilingue|bilingual)$/;

/**
 * Codes read as a language when they are alone. The rest are also those of a
 * country with another one: «SE» is Sweden and Northern Sami.
 */
const CODES = new Set(
  "es en fr de it pt nl pl sv da fi cs hu ro el".split(" "),
);

/** What may stand between two words; an «?» is not one, so it is not read. */
const BETWEEN = /[\s,.;:/|()+&-]+/;

/**
 * The languages a text names, or null when any part of it is not understood:
 * it may be a «not», a «maybe» or something that is no language at all.
 */
function read(value: string): Set<string> | null {
  const text = plain(value);
  if (CODES.has(text)) return new Set([text]);
  const codes = new Set<string>();
  for (const word of text.split(BETWEEN)) {
    if (!word || FILLER.test(word)) continue;
    const code = names().get(word);
    if (!code) return null;
    codes.add(code);
  }
  return codes.size > 0 ? codes : null;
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
  const spoken = new Set(mine.flatMap((codes) => [...(codes ?? [])]));
  if (theirs.some((codes) => [...(codes ?? [])].some((c) => spoken.has(c))))
    return true;
  const known = [theirs, mine].every((l) => l.length > 0 && !l.includes(null));
  return known ? false : null;
}

/** Whether something is taught in English, or null when it is not known. */
export const taughtInEnglish = (guide: readonly string[]) =>
  sharesLanguage(guide, ["en"]);
