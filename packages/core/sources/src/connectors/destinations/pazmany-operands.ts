// PDF lines have normalized spaces. These units signal ambiguity, never a
// conversion to ECTS. Only the exact credit rule can admit a value.
export const otherUnit =
  /(?:CFU|CP|LP|hp|CATS|leistungspunkte?|h[oö]gskolepo[aä]ng)/.source;
export const creditUnit = `(?:ECTS(?: credits?)?|credit points?|credits?|${otherUnit})`;
export const unitToken = String.raw`(?:${creditUnit}|\( ?${creditUnit} ?\))`;
export const operatorChar = /[-−‐‑‒–—/=~∼…±≥≤≈×÷*<>]/.source;
export const conjunction = /(?:[+&]|\b(?:or|and|to|bis|oder|und)\b)/.source;

const unitEnd = String.raw`(?![\p{L}\p{M}\p{N}_])`;
const number = /(?:\d+(?:[.,]\d+)?|[.,]\d+)/.source;
const amountStart = String.raw`(?:[(\[] ?)?(?:[+±−–—-] ?)?`;
export const signedAmount = `${amountStart}${number}`;
// Keep the opening delimiter of a grouped amount in the scanned phrase.
const initialOperand = String.raw`(?:(?=${signedAmount})|(?:\( ?)?${creditUnit}${unitEnd})`;
// Keep the label match and its exact span intact. Only the annotated
// alternative needs a second pass over the rest of the coordinated phrase.
export const annotatedAlternative = `${conjunction} ?(?:(?:ECTS|${otherUnit})${unitEnd}|${initialOperand}(?<operands>.*))`;

const unit = new RegExp(`^${creditUnit}$`, "iu");
// Short labels also occur in descriptions. Only credit modifiers can
// intervene between an amount and its unit in this form.
const creditAdjective =
  /(?:optional|elective|additional|extra|transferable|local|regional|foreign|performance|US)/
    .source;
const creditModifier = new RegExp(`^${creditAdjective}$`, "i");
const creditPrefix = new RegExp(
  String.raw`^(?:${creditUnit}${unitEnd}|\( ?((?:${creditAdjective} ){0,3})${creditUnit} ?\))`,
  "iu",
);
const hours = /^(?:hours?|hrs?|h)$/i;
const workloadUnit =
  /^(?:sessions?|days?|lectures?|workshops?|activit(?:y|ies))$/i;
const distributive = /for (?:each|every)/.source;
const rateWord = new RegExp(`^(?:per|for|${distributive})$`, "i");
const separatorToken = `(?:${conjunction}|${operatorChar}|[,:])`;
const separator = new RegExp(`^${separatorToken}$`, "iu");
const punctuation = /^[.;!?]$/;
// Consume both ends of a range together. Its dash cannot start an alternative.
const range = `${number}(?: ?(?:[-−‐‑‒–—]|to|bis) ?${number})*`;
const tokens = new RegExp(
  String.raw`${range}|${distributive}${unitEnd}|[\p{L}\p{M}_][\p{L}\p{M}\p{N}_]*|[^ ]`,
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

type Group = {
  first: number;
  end: number;
  operand: Operand;
  left: string;
  awaitingUnit: boolean;
};

// A bare "for" can introduce a qualifier. A unit in a later alternative
// cannot confirm the rate on behalf of the first operand.
function firstOperandHasUnit(denominator: string): boolean {
  for (const [token] of denominator.matchAll(tokens)) {
    if (unit.test(token)) return true;
    if (separator.test(token) || punctuation.test(token)) break;
  }
  return false;
}

const period =
  /^(?:terms?|semesters?|trimesters?|quarters?|weeks?|months?|years?|periods?)$/i;
const firstAmount = new RegExp(`^${amountStart}${range}`, "i");
const words = /[\p{L}\p{M}]+/gu;
const word = words.source;
const modifier = new RegExp(
  String.raw`^(?:${word}(?:[-‐‑]${word}){0,2}${unitEnd}|\( ?${word}(?:[ ‐‑-]${word}){0,2} ?\))`,
  "u",
);

// Allow a short qualifier between the first amount and its unit, counting
// each word even inside parentheses or compounds.
function qualifiedUnitEnd(
  phrase: string,
  kind: "workload" | "credit",
): number | undefined {
  const amount = firstAmount.exec(phrase);
  if (!amount) return;
  let rest = phrase.slice(amount[0].length).trimStart();
  let count = 0;
  while (rest) {
    const offset = phrase.length - rest.length;
    if (kind === "credit") {
      const credit = creditPrefix.exec(rest);
      if (credit) {
        const enclosed = credit[1]?.match(words)?.length ?? 0;
        if (count + enclosed > 3) return;
        return offset + credit[0].length;
      }
    }
    const token = modifier.exec(rest)?.[0];
    if (!token) return;
    if (kind === "workload" && (hours.test(token) || workloadUnit.test(token)))
      return offset + token.length;
    for (const [part] of token.matchAll(words)) {
      if (
        ++count > 3 ||
        (kind === "credit" && !creditModifier.test(part)) ||
        unit.test(part) ||
        period.test(part) ||
        rateWord.test(part) ||
        separator.test(part)
      )
        return;
    }
    rest = rest.slice(token.length).trimStart();
  }
}

function detachedSlash(phrase: string, index: number) {
  return phrase[index - 1] === " " && phrase[index + 1] === " ";
}

// Each outer separator must introduce a complete credit amount. Skip the
// initial group and balanced notes without reading their inner coordinations.
function hasExternalCredit(phrase: string) {
  const ends = groupEnds(phrase);
  const end = ends.get(0);
  if (end === undefined) return false;
  const join = new RegExp(separatorToken, "iuy");
  const skipSpace = (i: number) => (phrase[i] === " " ? i + 1 : i);
  const closes: number[] = [];
  let cursor = skipSpace(end + 1);
  do {
    join.lastIndex = cursor;
    if (!join.test(phrase)) return false;
    if (phrase[cursor] === "/" && !detachedSlash(phrase, cursor)) return false;
    cursor = skipSpace(join.lastIndex);
    while (phrase[cursor] === "(" || phrase[cursor] === "[") {
      const close = ends.get(cursor);
      if (close === undefined) return false;
      closes.push(close);
      cursor = skipSpace(cursor + 1);
    }

    const length = qualifiedUnitEnd(phrase.slice(cursor), "credit");
    if (length === undefined) return false;
    cursor = skipSpace(cursor + length);
    // A group can enclose one amount or several joined amounts.
    for (;;) {
      const note = ends.get(cursor);
      if (note !== undefined) cursor = skipSpace(note + 1);
      if (cursor !== closes.at(-1)) break;
      closes.pop();
      cursor = skipSpace(cursor + 1);
    }
  } while (cursor < phrase.length);
  return closes.length === 0;
}

function vetoesCredit(phrase: string, pending: boolean): boolean {
  if (pending && qualifiedUnitEnd(phrase, "workload") === undefined)
    return true;
  const nextAmount = new RegExp(` ?${signedAmount}`, "iy");
  const ends = groupEnds(phrase);
  const notes: Group[] = [];
  let operand: Operand = "numerator";
  let previous = "";
  let skipUntil = 0;
  for (const { 0: token, index } of phrase.matchAll(tokens)) {
    if (index < skipUntil) continue;
    const note = notes.at(-1);
    const opening = note?.first === index;
    const left = opening ? note.left : previous;
    const end = ends.get(index);
    if (end !== undefined) {
      const first = index + (phrase[index + 1] === " " ? 2 : 1);
      if (operand === "denominator") {
        // Resolve the unit before skipping the denominator. A leading
        // marker owns its enclosing group, otherwise stop at this close.
        if (
          (pending || note?.awaitingUnit) &&
          firstOperandHasUnit(phrase.slice(first, end))
        ) {
          pending = false;
          if (note?.awaitingUnit) {
            skipUntil = note.end;
            continue;
          }
        }
        skipUntil = end;
        operand = "workload";
      }
      notes.push({ first, end, operand, left, awaitingUnit: false });
    } else if (index === note?.end) {
      operand = note.operand;
      notes.pop();
    } else if (punctuation.test(token)) {
      // Punctuation ends only the current phrase. A unit outside a closed
      // qualifier still belongs to the amount before it.
      if (!note) break;
      skipUntil = note.end;
    } else if (unit.test(token)) {
      if (operand === "numerator") return true;
      if (operand === "denominator") {
        pending = false;
        if (note?.awaitingUnit) skipUntil = note.end;
      }
    } else if (rateWord.test(token)) {
      operand = "denominator";
      // Only a leading marker owns the group. In "(4 sessions per 1 CP
      // or 2 LP)" the group includes the numerator and its alternative.
      // "for" may introduce a qualifier. Without an amount, wait for
      // a unit ("for local credit") before excluding any coordination.
      nextAmount.lastIndex = index + token.length;
      const needsUnit = /^for$/i.test(token) && !nextAmount.test(phrase);
      if (note) note.awaitingUnit = opening && needsUnit;
      if (!needsUnit) {
        pending = false;
        if (opening) skipUntil = note.end;
      }
    } else if (operand === "numerator" && hours.test(token)) {
      operand = "workload";
    } else if (separator.test(token)) {
      if (note) note.awaitingUnit = false;
      // Only a new coordinated amount can resume the search. Numbers in
      // the denominator and arbitrary numbers in prose are not candidates.
      nextAmount.lastIndex = index + token.length;
      const newOperand = nextAmount.test(phrase);
      if (token === "/" && /[\p{L}\p{M})\]]$/u.test(left)) {
        // After a word, only a detached slash with a separate amount
        // coordinates alternatives ("40 hours / (+4 transferable CP)").
        operand =
          newOperand && detachedSlash(phrase, index)
            ? "numerator"
            : "denominator";
        if (operand === "denominator") {
          pending = false;
          if (opening) skipUntil = note.end;
        }
      } else if (
        newOperand &&
        !rateWord.test(left) &&
        /[\p{L}\p{M}\d)\]]$/u.test(left)
      ) {
        // A binary operator needs a left operand. A sign immediately
        // after "per" or a rate slash belongs to the denominator.
        operand = "numerator";
      }
    }
    previous = token;
  }
  return pending;
}

// The PDF profile consumes RegExp via both test (row flags) and exec
// (literal label spans). Apply the same structural veto in both paths.
export class PazmanyCreditPattern extends RegExp {
  override exec(line: string): RegExpExecArray | null {
    const match = super.exec(line);
    const grouped = match?.groups?.groupedAlternative;
    if (grouped !== undefined)
      return hasExternalCredit(grouped.replace(/\.$/, "")) ? match : null;
    const pending = match?.groups?.pendingOperand;
    const operands = pending ?? match?.groups?.operands;
    if (operands === undefined) return match;
    return vetoesCredit(operands, pending !== undefined) ? match : null;
  }
}
