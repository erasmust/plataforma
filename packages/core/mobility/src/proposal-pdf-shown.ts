import { isDrawn } from "./proposal-pdf-fonts.ts";

/**
 * How each kind of text of a proposal is written in the PDF: nothing is left
 * out or replaced without counting it, so the document can say so.
 */
export type ShownText = {
  text: string;
  /** Characters, as a reader counts them, with the mark in their place. */
  hidden: number;
  /** Characters without a drawing in any font that are left out. */
  unseen: number;
  /** Written with another character that reads the same. */
  replaced: boolean;
};

const graphemes = new Intl.Segmenter("es", { granularity: "grapheme" });

/** The characters that reverse the order or join a formula do mean something. */
const UNSEEN =
  /(?![\u202a-\u202e\u2061-\u2069])\p{Default_Ignorable_Code_Point}/gu;

/** Characters that read the same, common in the text of a PDF. */
const SAME_LETTERS: Readonly<Record<string, string>> = {
  "\u2010": "-",
  "\u2011": "-",
  // The Greek letter for the sign of «micro», which the font draws.
  "\u03bc": "\u00b5",
  "\ufb00": "ff",
  "\ufb03": "ffi",
  "\ufb04": "ffl",
};

/** They look like a space, but searching for one does not find them. */
const OTHER_SPACE = /[\u00a0\u1680\u2000-\u200a\u202f\u205f\u3000]/;
/** Without the byte order mark, that JavaScript takes for a space. */
const SPACES = /[^\S\ufeff]+/g;
const PADDED = /^([^\S\ufeff]*)([\s\S]*?)([^\S\ufeff]*)$/;

const LINE_END = /\r\n|[\n\r\v\f\u0085\u2028\u2029]/g;

/** Without looking at the font: the letters of most texts. */
const PLAIN = /^[\x20-\x7e\xa1-\xac\xae-\xff]*$/;

const allDrawn = (text: string) => {
  for (const char of text) if (!isDrawn(char)) return false;
  return true;
};

/**
 * `mark` takes the place of what has no drawing; the characters that go
 * together share one. `exact` is for codes, where no character is equivalent
 * to another and one that nobody sees is marked too. `lines` keeps the lines
 * and the spaces of a quote.
 */
export function shownText(
  source: string,
  mark: string,
  { exact = false, lines = false } = {},
): ShownText {
  const text = exact
    ? source
    : lines
      ? source.replace(LINE_END, "\n")
      : source.replace(SPACES, " ").trim();
  const replaced = !exact && OTHER_SPACE.test(source);
  const result = { text, hidden: 0, unseen: 0, replaced };
  if (PLAIN.test(lines ? text.replaceAll("\n", " ") : text)) return result;
  const parts: string[] = [];
  let afterMark = false;
  const hide = () => {
    result.hidden += 1;
    if (!afterMark) parts.push(mark);
    afterMark = true;
  };
  const addSpace = (space: string) => {
    if (!space) return;
    if (exact && /[^ ]/.test(space)) return hide();
    result.replaced ||= space.includes("\t");
    parts.push(space.replace(/\t/g, "    ").replace(/[^\n]/g, " "));
    afterMark = false;
  };
  for (const { segment } of graphemes.segment(text)) {
    // A mark may hang from a space, which still separates two words.
    const [, before = "", whole = "", after = ""] = PADDED.exec(segment) ?? [];
    addSpace(before);
    const seen = whole.replace(UNSEEN, "").normalize("NFC");
    const same = exact ? undefined : SAME_LETTERS[seen];
    const drawn = same ?? seen;
    const unseen = whole.match(UNSEEN)?.length ?? 0;
    if (allDrawn(drawn) && !(exact && unseen)) {
      result.unseen += unseen;
      result.replaced ||= same !== undefined;
      if (drawn) {
        parts.push(drawn);
        afterMark = false;
      }
    } else {
      hide();
    }
    addSpace(after);
  }
  result.text = parts.join("");
  return result;
}

/** A mark that the text itself does not have, so it cannot be confused. */
export function markFor(source: string): string {
  let mark = "[?]";
  while (source.includes(mark)) mark = `[?${mark.slice(1)}`;
  return mark;
}

/**
 * An address with the characters without a drawing in their percent form: it
 * opens the same page, and it can be copied.
 */
export function shownUrl(url: string, mark: string): ShownText {
  if (!URL.canParse(url)) return shownText(url, mark, { exact: true });
  const { href } = new URL(url);
  const same = Array.from(url.replace(/\p{Surrogate}/gu, "\ufffd"), (char) =>
    isDrawn(char) ? char : encodeURIComponent(char),
  ).join("");
  const text = URL.canParse(same) && new URL(same).href === href ? same : href;
  return { text, hidden: 0, unseen: 0, replaced: false };
}
