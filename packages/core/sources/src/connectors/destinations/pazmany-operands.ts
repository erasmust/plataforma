// PDF lines have normalized spaces. These units signal ambiguity, never a
// conversion to ECTS. Only the exact credit rule can admit a value.
export const otherUnit =
  /(?:CFU|CP|LP|hp|CATS|leistungspunkte?|h[oö]gskolepo[aä]ng)/.source;
export const creditUnit = `(?:ECTS(?: credits?)?|credit points?|credits?|${otherUnit})`;
export const operatorChar = /[-−‐‑‒–—/=~∼…±≥≤≈×÷*<>]/.source;
export const conjunction = /(?:[+&]|\b(?:or|and|to|bis|oder|und)\b)/.source;

const unitEnd = String.raw`(?![\p{L}\p{M}\p{N}_])`;
const number = /(?:\d+(?:[.,]\d+)?|[.,]\d+)/.source;
const signedAmount = String.raw`(?:[(\[] ?)?(?:[+±−–—-] ?)?${number}`;
const initialOperand = String.raw`(?:${signedAmount}|(?:\( ?)?${creditUnit}${unitEnd})`;
// Keep the label match and its exact span intact. Only the annotated
// alternative needs a second pass over the rest of the coordinated phrase.
export const annotatedAlternative = `${conjunction} ?(?:(?:ECTS|${otherUnit})${unitEnd}|${initialOperand}(?<operands>.*))`;

const unit = new RegExp(`^${creditUnit}$`, "iu");
const rateWord = /^(?:per|for)$/i;
const separator = new RegExp(`^(?:${conjunction}|${operatorChar}|[,:])$`, "iu");
// Consume both ends of a range together. Its dash cannot start an alternative.
const range = `${number}(?: ?(?:[-−‐‑‒–—]|to|bis) ?${number})*`;
const tokens = new RegExp(
  String.raw`${range}|[\p{L}\p{M}_][\p{L}\p{M}\p{N}_]*|[^ ]`,
  "giu",
);

function hasCreditUnit(phrase: string): boolean {
  const nextAmount = new RegExp(` ?${signedAmount}`, "iy");
  let numerator = true;
  let previous = "";
  const notes: { close: string; numerator: boolean }[] = [];
  for (const { 0: token, index } of phrase.matchAll(tokens)) {
    if (/^[.;!?]$/.test(token)) break;
    const note = notes.at(-1);
    if (token === "(" || token === "[") {
      // A closed qualifier has its own scope: "(optional for exchange)"
      // cannot hide a following unit, nor can "(per credit)" supply one.
      notes.push({ close: token === "(" ? ")" : "]", numerator });
    } else if (token === note?.close) {
      numerator = note.numerator;
      notes.pop();
    } else if (numerator && unit.test(token)) {
      return true;
    } else if (rateWord.test(token) || /^(?:hours?|hrs?|h)$/i.test(token)) {
      numerator = false;
    } else if (separator.test(token)) {
      // Only a new coordinated amount can resume the search. Numbers in
      // the denominator and arbitrary numbers in prose are not candidates.
      nextAmount.lastIndex = index + token.length;
      const newOperand = nextAmount.test(phrase);
      if (token === "/" && /[\p{L}\p{M})\]]$/u.test(previous)) {
        // After a word, only a detached slash with a separate amount
        // coordinates alternatives ("40 hours / (+4 transferable CP)").
        numerator =
          newOperand && phrase[index - 1] === " " && phrase[index + 1] === " ";
      } else if (
        newOperand &&
        !rateWord.test(previous) &&
        /[\p{L}\p{M}\d)\]]$/u.test(previous)
      ) {
        // A binary operator needs a left operand. A sign immediately
        // after "per", a slash or an opener belongs to the denominator.
        numerator = true;
      }
    }
    previous = token;
  }
  return false;
}

// The PDF profile consumes RegExp via both test (row flags) and exec
// (literal label spans). Apply the same structural veto in both paths.
export class PazmanyCreditPattern extends RegExp {
  override exec(line: string): RegExpExecArray | null {
    const match = super.exec(line);
    const operands = match?.groups?.operands;
    return operands !== undefined && !hasCreditUnit(operands) ? null : match;
  }
}
