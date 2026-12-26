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
// Keep the opening delimiter of a grouped amount in the scanned phrase.
const initialOperand = String.raw`(?:(?=${signedAmount})|(?:\( ?)?${creditUnit}${unitEnd})`;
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

// Only a balanced group can bound a qualifier or a rate. An interrupted
// denominator must not swallow a later alternative on the same line.
function groupEnds(phrase: string) {
  const ends = new Map<number, number>();
  const stack: { start: number; close: string }[] = [];
  for (const { 0: token, index } of phrase.matchAll(/[()[\]]/g)) {
    if (token === "(" || token === "[") {
      stack.push({ start: index, close: token === "(" ? ")" : "]" });
    } else {
      const open = stack.pop();
      if (open?.close === token) ends.set(open.start, index);
      else stack.length = 0;
    }
  }
  return ends;
}

type Operand = "numerator" | "workload" | "denominator";

function hasCreditUnit(phrase: string): boolean {
  const nextAmount = new RegExp(` ?${signedAmount}`, "iy");
  const ends = groupEnds(phrase);
  const notes: { end: number; operand: Operand }[] = [];
  let operand: Operand = "numerator";
  let previous = "";
  let skipUntil = 0;
  for (const { 0: token, index } of phrase.matchAll(tokens)) {
    if (index < skipUntil) continue;
    const note = notes.at(-1);
    const end = ends.get(index);
    if (end !== undefined) {
      notes.push({ end, operand });
      // Coordination inside a grouped denominator belongs to that rate.
      if (operand === "denominator") skipUntil = end;
    } else if (index === note?.end) {
      operand = note.operand;
      notes.pop();
    } else if (/^[.;!?]$/.test(token)) {
      // Punctuation ends only the current phrase. A unit outside a closed
      // qualifier still belongs to the amount before it.
      if (!note) break;
      skipUntil = note.end;
    } else if (operand === "numerator" && unit.test(token)) {
      return true;
    } else if (rateWord.test(token)) {
      operand = "denominator";
    } else if (operand === "numerator" && /^(?:hours?|hrs?|h)$/i.test(token)) {
      operand = "workload";
    } else if (separator.test(token)) {
      // Only a new coordinated amount can resume the search. Numbers in
      // the denominator and arbitrary numbers in prose are not candidates.
      nextAmount.lastIndex = index + token.length;
      const newOperand = nextAmount.test(phrase);
      if (token === "/" && /[\p{L}\p{M})\]]$/u.test(previous)) {
        // After a word, only a detached slash with a separate amount
        // coordinates alternatives ("40 hours / (+4 transferable CP)").
        operand =
          newOperand && phrase[index - 1] === " " && phrase[index + 1] === " "
            ? "numerator"
            : "denominator";
      } else if (
        newOperand &&
        !rateWord.test(previous) &&
        /[\p{L}\p{M}\d)\]]$/u.test(previous)
      ) {
        // A binary operator needs a left operand. A sign immediately
        // after "per", a slash or an opener belongs to the denominator.
        operand = "numerator";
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
