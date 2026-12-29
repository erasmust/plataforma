import {
  countPhoneDigits,
  PDF_MAILBOX,
  phonePatterns,
  samePdfHeading,
  wrappedPdfContacts,
} from "./pdf-contacts.ts";
import {
  collectPdfTitles,
  displayPdfTitle,
  hasPersonalTitle,
  type IntactRow,
  type PdfDeclarations,
  type PdfTitleEvidence,
  pdfLocatorCheck,
  pdfTitleSpans,
  trackPdfDeclarations,
} from "./pdf-evidence.ts";
import { normalizeLine } from "./text.ts";
import type {
  ConnectorExtractionProfile,
  HtmlSectionAnchors,
  HtmlTextAnchor,
  KeyValuePair,
  PiiProfileRules,
  PiiRemovalBreakdown,
  RawHtmlSectionAnchors,
  StructuredDocument,
  StructuredSection,
} from "./types.ts";

// Anchor at the start of a token and bound each component to avoid rescanning long words.
// Each sign of an address can be written its own way: «ana punto x [arroba] y.es».
const EMAIL_BRACKET_DOT = String.raw`[ \t\u00a0]{0,3}[[({<][ \t\u00a0]{0,2}(?:dot|punto)[ \t\u00a0]{0,2}[\])}>][ \t\u00a0]{0,3}`;
const EMAIL_WORD_DOT = String.raw`[ \t\u00a0]{1,3}(?:dot|punto)[ \t\u00a0]{1,3}`;
// Prose leaves no space before a full stop.
const EMAIL_LOOSE_DOT = String.raw`[ \t\u00a0]{1,3}\.[ \t\u00a0]{1,3}`;
const EMAIL_WRITTEN_DOT = `(?:${EMAIL_BRACKET_DOT}|${EMAIL_WORD_DOT}|${EMAIL_LOOSE_DOT})`;
const EMAIL_DOT = String.raw`(?:\.{1,3}|${EMAIL_WRITTEN_DOT})`;
const EMAIL_START = "(?<![a-z0-9._%+-])";
// Never start in the domain of another address: in «a.b@x.es-c.d@x.es» the
// second would leave the first name behind.
const EMAIL_FRESH = String.raw`(?<![a-z0-9._%+-][ \t\u00a0]{0,3}(?:@|[[(](?:at|arroba)[\])])[ \t\u00a0]{0,3})`;
// Words that are prose next to «punto», «arroba» or «at», never part of a name.
const EMAIL_PROSE =
  "(?!(?:an?|the|every|each|any|this|that|y|e|o|el|la|un|una|con|en|de)[ \\t\\u00a0])";
const EMAIL_WRITTEN_PART = `${EMAIL_PROSE}[a-z0-9._%+-]{1,64}${EMAIL_WRITTEN_DOT}`;
const EMAIL_LOCAL = `${EMAIL_START}(?:mailto:)?(?:${EMAIL_WRITTEN_PART}){0,3}[a-z0-9._%+-]{1,64}`;
const EMAIL_PATTERN = new RegExp(
  String.raw`${EMAIL_LOCAL}(?:@|[ \t\u00a0]{0,3}(?:\[(?:at|arroba)\]|\((?:at|arroba)\))[ \t\u00a0]{0,3})[a-z0-9.-]{1,253}(?:\.|[ \t\u00a0]{0,3}(?:\[(?:dot|punto)\]|\((?:dot|punto)\))[ \t\u00a0]{0,3})[a-z]{2,63}(?![a-z0-9-])`,
  "gi",
);
// Code reads the same as a sign between spaces («W @ x.reshape»), so there the
// ending has to be a known one: «B.no», «x.mT» and «x.lt(0)» are code.
const EMAIL_KNOWN_ENDING =
  "(?:es|com|org|edu|gov|int(?!\\()|net|eu|info|cat|eus|gal|be|bg|ch|cy|cz|de|dk|ee|fi|fr|gr|hr|hu|ie|it|lt(?!\\()|lu|lv|nl|pl|pt|ro|se|sk|tr|uk|university|academy|education|school|college|institute)(?![a-z0-9-])";
// A written sign leaves no doubt: any country.
const EMAIL_ENDING =
  "(?:[a-z]{2}|com|org|edu|net|info|cat|eus|gal|gov|int|university|academy|education|school|college|institute)(?![a-z0-9-])";
const EMAIL_LABELS = `(?:[a-z0-9-]{1,63}${EMAIL_DOT}){0,7}[a-z0-9-]{1,63}`;
const EMAIL_DOMAIN = `${EMAIL_LABELS}${EMAIL_DOT}${EMAIL_ENDING}`;
const EMAIL_KNOWN_DOMAIN = String.raw`${EMAIL_LABELS}(?:\.{1,3}${EMAIL_KNOWN_ENDING}|${EMAIL_WRITTEN_DOT}${EMAIL_ENDING})`;
// The ending can be followed by the rest of the domain: «.edu.ar». After a word
// it has to be short: «punto final» is prose.
const EMAIL_REST = String.raw`(?:(?:\.{1,3}|${EMAIL_BRACKET_DOT})[a-z0-9-]{1,63}(?![a-z0-9-])|${EMAIL_WORD_DOT}[a-z]{2,3}(?![a-z0-9-])){0,8}`;
const DISGUISED_EMAIL_PATTERN = new RegExp(
  String.raw`${EMAIL_FRESH}${EMAIL_LOCAL}(?:(?:@|[ \t\u00a0]{0,3}(?:[[({<][ \t\u00a0]{0,2}(?:at|arroba|@)[ \t\u00a0]{0,2}[\])}>]|[-_/](?:at|arroba)[-_/])[ \t\u00a0]{0,3})${EMAIL_DOMAIN}|[ \t\u00a0]{0,3}@[ \t\u00a0]{0,3}${EMAIL_KNOWN_DOMAIN})${EMAIL_REST}`,
  "gi",
);
// Without brackets the words are ordinary prose: «look at the dot com bubble».
// The English one needs a name that is not a plain word before it, and one with
// letters around a dot if the domain is written as usual: «3.2 at python.org».
const EMAIL_WORD_AT = String.raw`[ \t\u00a0]{1,3}at[ \t\u00a0]{1,3}${EMAIL_PROSE}`;
const EMAIL_DOTTED_NAME = `(?:(?:${EMAIL_WRITTEN_PART}){1,3}[a-z0-9._%+-]{1,64}|[a-z0-9_%+-]{0,63}[a-z][._][a-z][a-z0-9._%+-]{0,62}[a-z0-9]|(?!(?:self|model)\\.)[a-z]{3,63}[._][a-z])`;
const SPELLED_EMAIL_PATTERN = new RegExp(
  String.raw`${EMAIL_FRESH}(?:${EMAIL_LOCAL}[ \t\u00a0]{1,3}arroba[ \t\u00a0]{1,3}${EMAIL_PROSE}${EMAIL_DOMAIN}|${EMAIL_START}(?:${EMAIL_DOTTED_NAME}${EMAIL_WORD_AT}${EMAIL_DOMAIN}|(?=[a-z%+-]{0,64}[0-9._])[a-z0-9._%+-]{1,64}${EMAIL_WORD_AT}${EMAIL_LABELS}${EMAIL_WORD_DOT}${EMAIL_ENDING}))${EMAIL_REST}`,
  "gi",
);
// A name written with a dot is a person, or code if the sign is between spaces
// («model.weight @ x.reshape»). After «arroba», a usual dot is enough.
const EMAIL_ANY_ENDING = "[a-z]{2,63}(?![a-z0-9-])";
// Between spaces, any country or a usual ending, whatever is stuck to it:
// «.no[1]», «.at(tutoría)», «.at[a]». The exceptions are a closed list, so
// that no note can pass for code: a method that reads as a country with a
// whole argument naming a device or a type, «input.to(device)», or with a zero
// after a name of one or two letters, «df.at[0]». Anything else is taken as an
// address. «x.mT» is a transpose, by its capital.
const CODE_TARGET = String.raw`(?<=\.to)\(["']?(?:device|cpu|mps|(?:cuda|xpu)(?::\d+)?|(?:torch|np|jnp|tf)\.[a-z]+\d*)["']?[),]`;
const CODE_ZERO = String.raw`(?<=(?<![a-z0-9-])[a-z]{1,2}\.(?:lt|le|gt|ge|eq|ne|at))[(\[]0[)\]]`;
const EMAIL_LOOSE_ENDING = String.raw`\.(?!(?-i:mT))(?:[a-z]{2}|gov|int|mil|biz|name|mobi)(?![a-z0-9-])(?!${CODE_TARGET}|${CODE_ZERO})`;
const LOOSE_EMAIL_PATTERN = new RegExp(
  String.raw`${EMAIL_FRESH}${EMAIL_START}(?:${EMAIL_DOTTED_NAME}(?:(?:@|[ \t\u00a0]{0,3}(?:[[({<][ \t\u00a0]{0,2}(?:at|arroba|@)[ \t\u00a0]{0,2}[\])}>]|[-_/](?:at|arroba)[-_/])[ \t\u00a0]{0,3}|[ \t\u00a0]{1,3}(?:arroba|at)[ \t\u00a0]{1,3}${EMAIL_PROSE})${EMAIL_LABELS}${EMAIL_DOT}${EMAIL_ANY_ENDING}|[ \t\u00a0]{0,3}@[ \t\u00a0]{0,3}${EMAIL_LABELS}(?:${EMAIL_WRITTEN_DOT}${EMAIL_ANY_ENDING}|${EMAIL_LOOSE_ENDING}))|[a-z0-9._%+-]{1,64}[ \t\u00a0]{1,3}arroba[ \t\u00a0]{1,3}${EMAIL_PROSE}${EMAIL_LABELS}(?:\.|${EMAIL_BRACKET_DOT})${EMAIL_ANY_ENDING})`,
  "gi",
);
// The disguised ones first: the plain one would take only a part of them.
const EMAIL_PATTERNS = [
  DISGUISED_EMAIL_PATTERN,
  SPELLED_EMAIL_PATTERN,
  EMAIL_PATTERN,
  LOOSE_EMAIL_PATTERN,
];

/** For the checks that look for what the extraction should have removed. */
export function hasEmail(text: string): boolean {
  return EMAIL_PATTERNS.some((pattern) => text.search(pattern) >= 0);
}

export function emptyPiiBreakdown(): PiiRemovalBreakdown {
  return {
    metadata: 0,
    sections: 0,
    tableColumns: 0,
    inlineZones: 0,
    emails: 0,
    phones: 0,
    personalUrls: 0,
  };
}

export function addPiiBreakdown(
  target: PiiRemovalBreakdown,
  delta: PiiRemovalBreakdown,
): void {
  target.metadata += delta.metadata;
  target.sections += delta.sections;
  target.tableColumns += delta.tableColumns;
  target.inlineZones += delta.inlineZones;
  target.emails += delta.emails;
  target.phones += delta.phones;
  target.personalUrls += delta.personalUrls;
}

export function sumPiiBreakdown(breakdown: PiiRemovalBreakdown): number {
  return (
    breakdown.metadata +
    breakdown.sections +
    breakdown.tableColumns +
    breakdown.inlineZones +
    breakdown.emails +
    breakdown.phones +
    breakdown.personalUrls
  );
}

function matchesAny(text: string, patterns?: RegExp[]): boolean {
  if (!patterns || patterns.length === 0) return false;
  return patterns.some((re) => {
    re.lastIndex = 0;
    return re.test(text);
  });
}

function ensureGlobal(re: RegExp): RegExp {
  const flags = re.flags.includes("g") ? re.flags : `${re.flags}g`;
  return new RegExp(re.source, flags);
}

function tidyAfterScrub(text: string): string {
  return text
    .split("\n")
    .map((line) =>
      normalizeLine(
        line
          .replace(/\([\s,;/|-]*\)|\[[\s,;/|-]*\]/g, " ")
          .replace(/[,;|](?:\s*[,;|])+/g, ", ")
          .replace(/^[\s,;|/-]+|(?<![\s,;|/-])[\s,;|/-]+$/g, ""),
      ),
    )
    .filter((line) => line.length > 0)
    .join("\n");
}

function preserveCleanPunctuation(
  input: string,
  scrubbed: ScrubTextResult,
): string {
  if (sumPiiBreakdown(scrubbed.breakdown) > 0) return scrubbed.text;
  const normalized = input
    .split("\n")
    .map((line) => normalizeLine(line))
    .filter((line) => line.length > 0)
    .join("\n");
  return tidyAfterScrub(normalized) === scrubbed.text
    ? normalized
    : scrubbed.text;
}

export type ScrubTextResult = {
  text: string;
  breakdown: PiiRemovalBreakdown;
};

/**
 * Pattern-based PII scrubbing applied to every text fragment and extracted
 * field before persistence: strips emails, phone numbers and configured
 * personal directory URLs while keeping course codes, dates and decimal
 * credits intact.
 */
export function scrubPiiText(
  input: string,
  rules?: PiiProfileRules,
): ScrubTextResult {
  const breakdown = emptyPiiBreakdown();
  if (!input) return { text: "", breakdown };

  let text = input;

  // 1. Personal URLs declared by the connector profile.
  for (const pattern of rules?.personalUrlPatterns ?? []) {
    const globalRe = ensureGlobal(pattern);
    text = text.replace(globalRe, () => {
      breakdown.personalUrls++;
      return " ";
    });
  }

  // 2. Plain addresses, mailto links and common text obfuscations.
  const removeEmail = () => {
    breakdown.emails++;
    return " ";
  };
  if (rules?.pdfWrappedContacts) text = text.replace(PDF_MAILBOX, removeEmail);
  for (const pattern of EMAIL_PATTERNS)
    text = text.replace(pattern, removeEmail);

  // 3. Phone numbers (labeled -> international -> grouped local).
  for (const { pattern, minimumDigits } of phonePatterns) {
    text = text.replace(pattern, (match) => {
      if (countPhoneDigits(match) < minimumDigits) return match;
      breakdown.phones++;
      return " ";
    });
  }

  return {
    text: tidyAfterScrub(text),
    breakdown,
  };
}

export function isInlinePiiLine(line: string, patterns?: RegExp[]): boolean {
  if (!patterns || patterns.length === 0) return false;
  if (matchesAny(line, patterns)) return true;
  const colonIdx = line.search(/[:：]/);
  if (colonIdx > 0 && colonIdx <= 80) {
    const label = line.slice(0, colonIdx).trim();
    if (matchesAny(label, patterns)) return true;
  }
  return false;
}

export function normalizePiiLabel(label: string): string {
  return label
    .trim()
    .replace(/[:：]\s*$/, "")
    .trim();
}

export function isBarePiiLabel(line: string, patterns?: RegExp[]): boolean {
  return matchesAny(normalizePiiLabel(line), patterns);
}

function sameLanguageHeading(
  previous: string | null,
  next: string | null,
  groups?: RegExp[],
) {
  const left = normalizePiiLabel(previous ?? "");
  const right = normalizePiiLabel(next ?? "");
  return (
    left.toLowerCase() === right.toLowerCase() ||
    groups?.some((group) => group.test(left) && group.test(right))
  );
}

/** A continuation is only considered directly after an explicit name label. */
export function isWrappedNamePart(text: string): boolean {
  return /^(?:[\p{L}\p{M}'’-]+|[\p{L}]\.)(?:[ ,;]+(?:[\p{L}\p{M}'’-]+|[\p{L}]\.)){0,9}$/u.test(
    text.trim(),
  );
}

type PrivateCell = { pending: boolean; wrappedRole?: boolean };

/** Identify complete public notices on one original page. Map each row to
 * the first row of its own notice so duplicates retain separate locators. */
export function pdfNoticeRows(
  lines: readonly string[],
  pattern?: RegExp,
  breaks?: readonly number[],
) {
  const rows = new Map<number, number>();
  if (!pattern) return rows;
  const interrupted = new Set(breaks);
  const matches = lines
    .join("\n")
    .matchAll(new RegExp(pattern.source, pattern.ignoreCase ? "gim" : "gm"));
  let first = 0;
  let offset = 0;
  for (const match of matches) {
    while (offset < match.index) offset += (lines[first++]?.length ?? 0) + 1;
    const parts = match[0].split("\n");
    if (
      parts.some(
        (part, i) =>
          lines[first + i] !== part || (i > 0 && interrupted.has(first + i)),
      )
    )
      continue;
    for (let i = 0; i < parts.length; i++) rows.set(first + i, first);
  }
  return rows;
}

type NameBoundary = {
  noticeRows?: ReadonlyMap<number, number>;
  cells?: ReadonlyMap<number, PrivateCell>;
  labels: RegExp[];
  suffix?: RegExp;
  wrappedSuffixes?: ReadonlyMap<number, TextRange>;
  guardedFieldValue?: RegExp;
  academicPrefix?: PiiProfileRules["pdfAcademicPrefix"];
  prefix?: RegExp;
  embeddedPrefix?: RegExp;
  active: boolean;
  assignment?: "verified" | "uncertain";
  /** Bare personal label awaiting an explicit topic heading or next section. */
  bareTutor?: "awaiting" | "corroborated" | "corroborated-active" | "ambiguous";
  /** A bare-label value was hidden in an assignment section with no surviving line after it yet. */
  hiddenBeforeEnd?: boolean;
  ambiguous: boolean;
};

function isSingleBareWord(text: string): boolean {
  return /^\p{L}[\p{L}\p{M}'’-]*\.?$/u.test(text.trim());
}

function hasNamePrefix(text: string, name?: NameBoundary): boolean {
  return !!(name?.prefix?.test(text) || name?.embeddedPrefix?.test(text));
}

function continuesName(line: string, name: NameBoundary): boolean {
  if (isWrappedNamePart(line) || hasNamePrefix(line, name)) return true;
  if (!name.suffix) return false;
  // Neither punctuation nor annotations prove a boundary. A prefix beside
  // a staff label or a row inside the block must stand on its own.
  if (name.academicPrefix && !name.academicPrefix(line, "", "")) return true;
  // A contact or list separator can conceal a name until the row is cleaned.
  // Check that projection before releasing it or ending the name guard.
  const clean = scrubPiiText(line);
  return (
    sumPiiBreakdown(clean.breakdown) > 0 ||
    isWrappedNamePart(clean.text) ||
    hasNamePrefix(clean.text, name)
  );
}

const embeddedLabelCache = new WeakMap<RegExp, RegExp>();

// Match the same word boundary as the PDF role detector. Leave a label
// at offset zero to the dedicated rules for whole rows (including bare Tutor:).
export function matchesEmbeddedLabel(text: string, pattern?: RegExp): boolean {
  if (!pattern) return false;
  let embedded = embeddedLabelCache.get(pattern);
  if (!embedded) {
    const source = pattern.source.replace(/^\^/, "");
    embedded = new RegExp(String.raw`(?<=.)\b(?:${source})`, pattern.flags);
    embeddedLabelCache.set(pattern, embedded);
  }
  return embedded.test(text);
}

type AssignmentContext = {
  rules: NonNullable<PiiProfileRules["pdfAnonymousAssignment"]>;
  canRetainAssignment: boolean;
  original: readonly string[];
  breaks?: ReadonlySet<number>;
  roleEnds?: ReadonlySet<number>;
  tutoringCells?: ReadonlySet<number>;
};

// A masked contact, a removed source row or an earlier personal label
// cannot supply part of an anonymous assignment, even if its text fits.
function provenAssignmentEnd(
  context: AssignmentContext,
  lines: string[],
  index: number,
  cells: NameBoundary["cells"],
  kept: string[],
  removed: ReadonlySet<string>,
) {
  const { rules, original } = context;
  if (!context.canRetainAssignment) return;
  const table = context.roleEnds?.has(index);
  const start = table ? index - 2 : index;
  const end = index + (table ? rules.verifiedTailLines : 2);
  if (start < 0 || end >= original.length) return;
  if (table) {
    // The lead and its centred label must both have survived in order.
    for (let i = start; i < index; i++) {
      const line = original[i];
      if (!line || kept.at(i - index) !== line || removed.has(line)) return;
    }
  } else if (
    !rules.opening.test(original[index + 1] ?? "") ||
    !rules.closing.test(original[index + 2] ?? "")
  )
    return;
  for (let i = start; i <= end; i++) {
    if (
      lines[i] !== original[i] ||
      cells?.has(i) ||
      (i > start && context.breaks?.has(i))
    )
      return;
  }
  return end;
}

/** Drops configured labels (and wrapped next-line values) plus single-line inline PII matches. */
export function stripInlinePiiLines(
  lines: string[],
  patterns?: RegExp[],
  linePatterns?: RegExp[],
  awaitingValue = false,
  name?: NameBoundary,
  keptOrigins?: { lineIndex: number; column: number }[],
  context?: AssignmentContext,
  repeatedTitle?: string,
) {
  const kept: string[] = [];
  const removed = new Set<string>();
  let count = 0;
  const assignment = context?.rules;
  let lastProvenLine = -1;
  for (const [lineIndex, rawLine] of lines.entries()) {
    const cell = name?.cells?.get(lineIndex);
    if (name && cell) {
      const original = context?.original[lineIndex] ?? "";
      if (
        context &&
        (cell.wrappedRole ||
          context.tutoringCells?.has(lineIndex) ||
          context.rules.personalLabel?.test(original) ||
          matchesEmbeddedLabel(original, context.rules.cellLabel) ||
          hasNamePrefix(original, name))
      ) {
        name.assignment = "uncertain";
        name.bareTutor = undefined;
      } else if (
        context &&
        !name.assignment &&
        context.rules.barePersonalLabel?.test(original)
      ) {
        if (name.bareTutor) {
          name.ambiguous = true;
          name.bareTutor = "ambiguous";
        } else {
          name.bareTutor = "awaiting";
        }
        awaitingValue = false;
        name.active = true;
        count++;
        continue;
      } else if (name.bareTutor) {
        name.ambiguous = true;
        name.bareTutor = "ambiguous";
        awaitingValue = false;
        name.active = true;
        count++;
        continue;
      }
      if (name.assignment) name.ambiguous = true;
      awaitingValue = cell.pending;
      name.active = true;
      count++;
      continue;
    }
    if (
      (name?.assignment || name?.bareTutor) &&
      context &&
      rawLine !== context.original[lineIndex]
    ) {
      name.ambiguous = true;
      if (name.bareTutor) name.bareTutor = "ambiguous";
    }
    let nextColumn = 0;
    for (const line of rawLine.split("\n")) {
      const column = nextColumn;
      nextColumn += line.length + 1;
      if (!line.trim()) continue;
      if (name?.assignment) {
        // A proven entry is independent of the private continuation. Do
        // not release the next line, even on an inherited page.
        const verified = name.assignment === "verified";
        const margin = verified && lineIndex === 0 && line === repeatedTitle;
        if (
          rawLine === line &&
          (!context || context.original[lineIndex] === line) &&
          (margin || assignment?.independentActivity(line, verified))
        ) {
          kept.push(line);
          keptOrigins?.push({ lineIndex, column });
          continue;
        }
        name.ambiguous = true;
        removed.add(line);
        count++;
        continue;
      }
      if (name?.bareTutor) {
        const intact =
          rawLine === line &&
          (!context || context.original[lineIndex] === line);
        if (intact && assignment?.topicHeading?.(line)) {
          name.bareTutor = undefined;
          name.active = false;
          awaitingValue = false;
          kept.push(line);
          keptOrigins?.push({ lineIndex, column });
          continue;
        }
        if (intact && assignment?.independentActivity(line, false)) {
          if (
            name.bareTutor === "awaiting" ||
            name.bareTutor === "corroborated"
          ) {
            name.bareTutor = "corroborated-active";
          }
          kept.push(line);
          keptOrigins?.push({ lineIndex, column });
          continue;
        }
        if (
          intact &&
          name.bareTutor === "awaiting" &&
          assignment?.corroboratedPersonalValue?.(line)
        ) {
          name.bareTutor = "corroborated";
        } else {
          name.bareTutor = "ambiguous";
          name.ambiguous = true;
        }
        removed.add(line);
        continue;
      }
      if (name?.noticeRows?.has(lineIndex) && rawLine === line) {
        // A public notice never releases a following private continuation.
        kept.push(line);
        keptOrigins?.push({ lineIndex, column });
        continue;
      }
      const suffix = name?.suffix?.exec(line);
      const wrapped = name?.wrappedSuffixes?.get(lineIndex);
      if (matchesAny(line, linePatterns)) {
        awaitingValue = false;
        if (name)
          name.active =
            (name.active && !!name.academicPrefix) ||
            isInlinePiiLine(line, name.labels);
        removed.add(line);
        count++;
      } else if (isInlinePiiLine(line, patterns)) {
        if (
          context &&
          name &&
          !name.assignment &&
          context.rules.barePersonalLabel?.test(line)
        ) {
          if (name.bareTutor) {
            name.ambiguous = true;
            name.bareTutor = "ambiguous";
          } else {
            name.bareTutor = "awaiting";
          }
          awaitingValue = false;
          name.active = true;
          removed.add(line);
          count++;
          continue;
        }
        if (context && name && context.rules.label.test(line)) {
          const end =
            !awaitingValue && !name.active && rawLine === line
              ? provenAssignmentEnd(
                  context,
                  lines,
                  lineIndex,
                  name.cells,
                  kept,
                  removed,
                )
              : undefined;
          if (end !== undefined) {
            lastProvenLine = end;
            kept.push(line);
            keptOrigins?.push({ lineIndex, column });
            continue;
          }
          name.ambiguous = true;
          name.assignment = "uncertain";
        }
        awaitingValue = isBarePiiLabel(line, patterns);
        if (name) {
          name.active =
            (name.active && !!name.academicPrefix) ||
            isInlinePiiLine(line, name.labels);
          // A bare role can also end a wrapped sentence. Keep the possible
          // name private and surface the loss even for a single removed line.
          if (name.active && awaitingValue && !/[:：]\s*$/.test(line)) {
            name.ambiguous = true;
          }
        }
        removed.add(line);
        count++;
      } else if (name && (suffix || wrapped)) {
        // Retire the entire original row (including its key-value pair).
        // A pending value cannot be certified by its own prefix.
        const start = Math.min(
          suffix?.index ?? line.length,
          wrapped?.startOffset ?? line.length,
        );
        const end = Math.max(
          suffix ? suffix.index + suffix[0].length : 0,
          wrapped?.endOffset ?? 0,
        );
        const prefix = line.slice(0, start).trimEnd();
        if (
          !awaitingValue &&
          (!name.active || name.academicPrefix) &&
          /[.!?]$/.test(prefix) &&
          !continuesName(prefix, name)
        ) {
          kept.push(prefix);
          keptOrigins?.push({ lineIndex, column });
        } else {
          name.ambiguous = true;
        }
        name.active = true;
        awaitingValue = !line.slice(end).trim();
        if (wrapped || !/[:：]$/.test(line.slice(start, end)))
          name.ambiguous = true;
        removed.add(line);
        count++;
      } else if (
        awaitingValue ||
        (name?.active &&
          !(
            lineIndex === 0 &&
            rawLine === line &&
            name.guardedFieldValue?.test(line)
          ) &&
          continuesName(line, name))
      ) {
        if (!awaitingValue && name) name.ambiguous = true;
        else if (awaitingValue && context && name) {
          if (isSingleBareWord(line)) name.ambiguous = true;
          else name.hiddenBeforeEnd = true;
        }
        removed.add(line);
        awaitingValue = false;
      } else {
        if (name) {
          // A single academic sentence does not release subsequent rows.
          if (!name.academicPrefix) name.active = false;
          name.hiddenBeforeEnd = false;
        }
        kept.push(line);
        keptOrigins?.push({ lineIndex, column });
      }
    }
    if (name && lineIndex === lastProvenLine) {
      // Validation stops at the last cell. Restore continuation checks
      // before processing any unverified text, including a page break.
      name.active = true;
      name.assignment = "verified";
    }
  }
  return { kept, removed, count, awaitingValue };
}

type CleanLine = { text: string; offset: number };
type TextRange = { startOffset: number; endOffset: number };

// Search only inside this PDF and only from a complete, explicitly
// credited subject or role value. Propagate offsets, never the identity.
// Fold a discretionary word break for matching only. Each sentence
// boundary is mapped back to the original row before masking.
function repeatedStaffReferences(
  sections: StructuredSection[],
  rules: PiiProfileRules,
) {
  const credit = rules.pdfStaffReferences;
  const academic = rules.pdfAcademicContinuation;
  if (!credit || !academic) return;
  const blocks: {
    heading: string | null;
    lines: { id: string; row: number; line: string; start: number }[];
    text: string;
    folds: number[];
    declarations: Map<number, number>;
  }[] = [];
  for (const section of sections) {
    let block = blocks.at(-1);
    if (
      !block ||
      !sameLanguageHeading(
        block.heading,
        section.heading,
        rules.pdfStaffHeadingGroups,
      )
    ) {
      block = {
        heading: section.heading,
        lines: [],
        text: "",
        folds: [],
        declarations: new Map(),
      };
      blocks.push(block);
    }
    for (const [row, line] of section.lines.entries()) {
      block.lines.push({ id: section.id, row, line, start: block.text.length });
      block.text += `${line}\n`;
    }
  }
  // Case conversion and composition can change length. Use complete
  // lexical spans for comparison and keep offsets in the untouched text.
  // Treat a run of initials as one lexical unit, so neither the last
  // initial nor the surname in isolation can establish the same credit.
  // Expand the run only for comparison and validation, never in the PDF.
  const word = String.raw`[\p{L}\p{M}\p{N}\p{Dash}'’_]`;
  const initials = new RegExp(
    String.raw`(?<!${word})\p{L}\.(?:\s*(?:\p{Dash}\s*)?\p{L}\.)*(?!${word})`,
    "gu",
  );
  const tokens = new RegExp(`${initials.source}|${word}+`, "gu");
  const expand = (value: string) =>
    value.replace(
      initials,
      (part) => part.match(/\p{L}\./gu)?.join(" ") ?? part,
    );
  const key = (value: string) =>
    expand(value).normalize().toLowerCase().toUpperCase();
  const names = new Map<number, Set<string>>();
  const record = (candidate: string) => {
    const value = candidate.trim().replaceAll("\n", " ");
    if (!isWrappedNamePart(expand(value)) || !/\p{L}{2}/u.test(value)) return;
    const count = value.match(tokens)?.length;
    if (!count) return;
    const known = names.get(count) ?? new Set<string>();
    known.add(key(value));
    names.set(count, known);
  };
  const withoutTitle = (text: string) => {
    const prefix = text.matchAll(credit.honorific).next().value;
    return prefix?.index === 0 ? text.slice(prefix[0].length) : text;
  };
  for (const block of blocks) {
    const { heading, folds } = block;
    block.text = block.text.replace(
      /(?<=\p{L})[\p{Dash}\u00ad]\n(?=\p{L})/gu,
      (_, at: number) => {
        folds.push(at - 2 * folds.length);
        return "";
      },
    );
    const text = block.text;
    for (const m of text.matchAll(credit.subject)) {
      const subject = (m.groups?.agent ?? m.groups?.passive ?? "").trim();
      const value = withoutTitle(subject);
      block.declarations.set(
        m.index + m[0].indexOf(subject) + subject.length - value.length,
        m.groups?.stop ? m.index + m[0].length : 0,
      );
      record(value);
    }
    const reading = heading ? `${heading}:\n${text}` : text;
    for (const m of reading.matchAll(ensureGlobal(credit.label))) {
      const parts: string[] = [];
      const value = withoutTitle(reading.slice(m.index + m[0].length));
      // Determine the full initial sequence before interpreting row stops.
      // Only a separator between two dotted letters may span rows. Other
      // breaks still bound each candidate cell and its original offsets.
      for (const row of expand(value).split("\n")) {
        const initial = /(?:^|\s)\p{L}\.$/u.test(row);
        const part = initial ? row : row.replace(/\.$/, "");
        if (!part || !isWrappedNamePart(part) || academic.subject.test(row))
          break;
        parts.push(part);
        if (!initial && row.endsWith(".")) break;
      }
      block.declarations.set(text.length - value.length, 0);
      record(parts.join(" "));
    }
  }
  const masks = new Map<string, Map<number, TextRange[]>>();
  if (!names.size) return masks;
  for (const { heading, lines, text, folds, declarations } of blocks) {
    if (!academic.heading.test(heading ?? "")) continue;
    const sourceOffset = (position: number) =>
      position + 2 * folds.filter((offset) => offset <= position).length;
    const prose = text.replaceAll("\n", " ");
    const titles = new Map<number, number>();
    for (const title of prose.matchAll(credit.honorific))
      titles.set(title.index + title[0].length, title.index);
    const words = Array.from(prose.matchAll(tokens));
    for (const [count, identities] of names) {
      for (const [index, token] of words.entries()) {
        const last = words[index + count - 1];
        if (!last) break;
        const start = token.index;
        const end = last.index + last[0].length;
        if (!identities.has(key(prose.slice(start, end)))) continue;
        // The staff guard owns unambiguous declarations. For a terminal
        // stop before a verb, require corroboration in a separate source
        // complement before extending the mask over the predicate.
        const declared = declarations.get(start);
        if (declared === 0) continue;
        const prefix = titles.get(start) ?? start;
        if (
          declared !== undefined &&
          !words.some((w, i) => {
            const tail = words[i + count - 1];
            return (
              tail &&
              w.index !== start &&
              credit.source.test(
                prose.slice(0, titles.get(w.index) ?? w.index),
              ) &&
              key(prose.slice(w.index, tail.index + tail[0].length)) ===
                key(prose.slice(start, end))
            );
          })
        )
          continue;
        if (
          declared === undefined &&
          count === 1 &&
          !credit.source.test(prose.slice(0, prefix))
        )
          continue;
        let left = prefix;
        while (left > 0 && !/[.!?]/.test(prose[left - 1] ?? "")) left--;
        let right = declared ?? end;
        while (right < prose.length && !/[.!?]/.test(prose[right] ?? ""))
          right++;
        left = sourceOffset(left);
        right = sourceOffset(right);
        const first = sourceOffset(start);
        for (const row of lines) {
          if (row.start > right) break;
          if (row.start + row.line.length <= left) continue;
          // A neighbouring metadata cell is not part of this sentence.
          if (
            row.start + row.line.length <= first &&
            rules.pdfStaffCell?.test(row.line)
          )
            continue;
          const rows = masks.get(row.id) ?? new Map<number, TextRange[]>();
          const spans = rows.get(row.row) ?? [];
          spans.push({
            startOffset: Math.max(0, left - row.start),
            endOffset: Math.min(row.line.length, right + 1 - row.start),
          });
          rows.set(row.row, spans);
          masks.set(row.id, rows);
        }
      }
    }
  }
  return masks;
}

// Match an attribution before deciding which physical rows can survive.
// Only row-local boundaries go back to the sanitizer. Neither version of
// the search text can supply a value, a pair or a quote.
function wrappedNameSuffixes(
  sections: StructuredSection[],
  suffix: RegExp,
  rules: PiiProfileRules,
  acrossHeadings = false,
  found = new Map<string, Map<number, TextRange>>(),
) {
  const pattern = new RegExp(
    suffix.source,
    [...new Set(`${suffix.flags}gm`)].join(""),
  );
  for (let i = 0; i < sections.length; ) {
    const blockStart = i;
    const first = sections[i++];
    if (!first) break;
    const block = [first];
    while (i < sections.length) {
      const next = sections[i];
      if (
        !next ||
        !(
          acrossHeadings ||
          sameLanguageHeading(
            first.heading,
            next.heading,
            rules.pdfLanguageHeadingGroups,
          ) ||
          sameLanguageHeading(
            first.heading,
            next.heading,
            rules.pdfStaffHeadingGroups,
          )
        )
      )
        break;
      block.push(next);
      i++;
    }
    // Cell membership is independent of permission to keep a value.
    // A plausible first row need not be the last row of a column.
    let cell = 0;
    let column = 0;
    const original = block.flatMap((section, index) => {
      const { id, lines, pdfLineBreaks, heading } = section;
      const previous = sections[blockStart + index - 1];
      if (section.headingOnPage)
        cell = heading && rules.pdfStaffCell?.test(heading) ? ++column : 0;
      // The first value can follow an empty label on the previous page.
      // An ordinary page continuation is not another declaration.
      const cellHeading =
        heading &&
        (section.headingOnPage ||
          (previous?.heading === heading && previous.lines.length === 0))
          ? heading
          : undefined;
      // A complete academic cell can precede an independent predicate.
      // It cannot release an unverified subject or any following row.
      // Equivalent headings are scanned separately before the wider pass.
      // Both passes need the real preceding heading to certify a cell.
      const independent =
        rules.pdfStaffAttribution &&
        section.headingOnPage &&
        heading &&
        lines.length === 1 &&
        (rules.pdfStaffBoundary?.(heading, lines) ||
          rules.pdfStaffFollowUp?.(
            heading,
            lines,
            sections[blockStart + index - 1]?.heading ?? null,
          ));
      // Only a predicate plus its agent can span different headers. Public
      // notices remain independent evidence, never part of a redaction.
      const notices = acrossHeadings
        ? pdfNoticeRows(lines, rules.pdfStaffNotice, pdfLineBreaks)
        : undefined;
      return lines.flatMap((line, index) => {
        if (notices?.has(index)) return [];
        if (rules.pdfStaffCell?.test(line)) cell = ++column;
        const interruption =
          acrossHeadings &&
          rules.pdfStaffInterruption?.(
            line,
            index === 0 ? cellHeading : undefined,
            lines[index - 1] ?? previous?.lines.at(-1),
          );
        return [
          {
            id,
            index,
            line,
            source: line,
            independent,
            interruption,
            cell: acrossHeadings ? cell : 0,
            pair: rules.pdfStaffPair?.(
              line,
              index === 0 && lines.length === 1 ? cellHeading : undefined,
            ),
          },
        ];
      });
    });
    const wrap = /\p{L}[\p{Dash}\u00ad]$/u;
    const scan = (rows: typeof original, unwrap: boolean) => {
      let text = "";
      const starts = rows.map(({ line }, index) => {
        const start = text.length;
        text +=
          unwrap &&
          wrap.test(line) &&
          /^\p{L}/u.test(rows[index + 1]?.line ?? "")
            ? line.slice(0, -1)
            : `${line}\n`;
        return start;
      });
      let row = 0;
      for (const match of text.matchAll(pattern)) {
        const end = match.index + match[0].length;
        while ((starts[row + 1] ?? Infinity) <= match.index) row++;
        // The subject expression accepts whitespace. A removed column
        // before a self-contained attribution cannot itself be its subject.
        // Only withhold intervening rows between real matched endpoints.
        while (rows[row]?.line === "" && (starts[row + 1] ?? Infinity) < end)
          row++;
        // A match ending at the next row's start consumed the separator
        // and can depend on a lookahead into that row.
        const firstRow = rows[row];
        if (
          (starts[row + 1] ?? Infinity) > end &&
          firstRow?.line === firstRow?.source
        )
          continue;
        for (let j = row; (starts[j] ?? Infinity) < end; j++) {
          const current = rows[j];
          const start = starts[j];
          if (!current || start === undefined) break;
          // Only protect a certified cell when the complete attribution
          // can start *after* it. Keep guarding all unverified rows on
          // either side, including earlier rows in the same match.
          const pair = current.line === current.source && current.pair;
          // A run of verified cells can precede another subject. Check
          // the predicate again after the entire run, never after a label alone.
          let subject = j + 1;
          while (rows[subject]?.pair) subject++;
          const next = starts[subject];
          if (
            next !== undefined &&
            next < end &&
            (current.independent || pair)
          ) {
            // Some predicates require a following object by lookahead.
            // Retain that context, but insist on the original end offset.
            const nested = rules.pdfStaffAttribution?.exec(text.slice(next));
            if (nested?.index === 0 && next + nested[0].length === end)
              continue;
          }
          const spans = found.get(current.id) ?? new Map<number, TextRange>();
          const previous = spans.get(current.index);
          // Scrubbing can expose a match even inside one row. Offsets in
          // that projection cannot be used to release any original prefix.
          spans.set(
            current.index,
            current.line !== current.source
              ? { startOffset: 0, endOffset: current.source.length }
              : {
                  startOffset: Math.min(
                    previous?.startOffset ?? Infinity,
                    Math.max(0, match.index - start),
                  ),
                  endOffset: Math.max(
                    previous?.endOffset ?? 0,
                    Math.min(current.line.length, end - start),
                  ),
                },
          );
          found.set(current.id, spans);
        }
      }
    };
    // A standalone contact can disappear between a verb and its agent.
    // Keep both readings and the original row indices even after a gap.
    let changed = false;
    const visible = original.flatMap((row) => {
      const clean = scrubPiiText(row.line, rules);
      if (!sumPiiBreakdown(clean.breakdown)) return [row];
      changed = true;
      return clean.text ? [{ ...row, line: clean.text }] : [];
    });
    for (const rows of changed ? [original, visible] : [original]) {
      if (rows === original && rows.length < 2) continue;
      const scanRows = (reading: typeof original) => {
        scan(reading, false);
        if (reading.some(({ line }) => wrap.test(line))) scan(reading, true);
      };
      scanRows(rows);
      // Supplement the original reading across interleaved columns.
      // Only add redactions. Keep source indices and never project this
      // reading into the document, fields or citations.
      if (!rows.some((row) => row.interruption || row.cell)) continue;
      const reading = rows.filter(({ interruption }) => !interruption);
      if (reading.length < rows.length) scanRows(reading);
      // A printed label can interrupt a clause at any word. The agent
      // before it and the predicate after it may each occupy several rows.
      // Keep every row of the two ends and test the attribution grammar
      // at each possible return from the displaced column. A blank row
      // still has its original location for withholding, never for quoting.
      for (let first = 1; first < reading.length; first++) {
        const cell = reading[first]?.cell;
        if (!cell || reading[first - 1]?.cell === cell) continue;
        const projection = reading.slice();
        for (let last = first; last + 1 < reading.length; last++) {
          const omitted = reading[last];
          if (!omitted?.cell) break;
          projection[last] = { ...omitted, line: "" };
          scanRows(projection);
        }
      }
    }
  }
  if (!acrossHeadings && rules.pdfStaffAttribution)
    wrappedNameSuffixes(
      sections,
      rules.pdfStaffAttribution,
      rules,
      true,
      found,
    );
  return found;
}

// Inspect the row as it will be displayed *before* admitting any part of
// it to the clean document, including the pairs and the literal ranges.
function protectPdfRows(
  lines: string[],
  rows: readonly { sectionId: string; index: number }[],
  cells: Map<string, Map<number, PrivateCell>>,
  cell: RegExp,
  rules: PiiProfileRules,
  name: NameBoundary,
  breakdown: PiiRemovalBreakdown,
  assignmentSections: ReadonlySet<string>,
) {
  const visible = lines.map((masked, index) => {
    if (
      !masked.includes("\n") &&
      !matchesAny(masked, rules.personalUrlPatterns)
    )
      return masked;
    const parts = masked.split("\n").map((part) => scrubPiiText(part, rules));
    const joined = parts
      .map((p) => p.text)
      .filter(Boolean)
      .join(" ");
    const combined = scrubPiiText(joined, rules);
    if (
      sumPiiBreakdown(combined.breakdown) ||
      parts.some(({ breakdown: b }) => b.personalUrls && (b.phones || b.emails))
    ) {
      name.ambiguous = true;
      for (const part of parts) addPiiBreakdown(breakdown, part.breakdown);
      addPiiBreakdown(breakdown, combined.breakdown);
      lines[index] = "";
    }
    return joined;
  });
  // Match across physical rows, including inherited pages. Forward only
  // the continuation state, never the private suffix or the academic prefix.
  const checkLabels = (unwrap: boolean) => {
    let text = "";
    const starts: number[] = [];
    for (const [i, line] of visible.entries()) {
      starts.push(text.length);
      text +=
        unwrap && /\p{L}-$/u.test(line) && /^\p{L}/u.test(visible[i + 1] ?? "")
          ? line.slice(0, -1)
          : `${line}\n`;
    }
    let first = 0;
    for (const match of text.matchAll(ensureGlobal(cell))) {
      const end = match.index + match[0].length;
      while ((starts[first + 1] ?? Infinity) <= match.index) first++;
      let last = first;
      while ((starts[last + 1] ?? Infinity) < end) last++;
      if (unwrap && first === last) continue;
      const current = lines[first];
      const next = lines[first + 1];
      // Defer only a whole, unmodified bare label to the inline rules.
      // They still remove it unless the original section proves the activity.
      if (
        first === last &&
        assignmentSections.has(rows[first]?.sectionId ?? "") &&
        current === match[0] &&
        current === visible[first] &&
        rules.pdfAnonymousAssignment?.label.test(current) &&
        isInlinePiiLine(current, rules.inlineLabelPatterns)
      )
        continue;
      if (
        first === last &&
        current &&
        next &&
        end === (starts[first] ?? 0) + current.length &&
        rows[first]?.sectionId === rows[first + 1]?.sectionId &&
        current === visible[first] &&
        next === visible[first + 1] &&
        rules.pdfLiteralEvidence?.roleInProse(current, next)
      )
        continue;
      if (
        first !== last ||
        match.index !== starts[first] ||
        lines[first] !== visible[first]
      )
        name.ambiguous = true;
      const row = rows[last];
      if (!row) continue;
      const suffix = text.slice(end);
      const pending = /^[ \t]*[:：]?[ \t]*(?:\n|$)/u.test(suffix);
      if (pending && !/[:：]$/.test(match[0]) && !/^[ \t]*[:：]/.test(suffix))
        name.ambiguous = true;
      const section =
        cells.get(row.sectionId) ?? new Map<number, PrivateCell>();
      const previous = section.get(row.index);
      // The final physical row alone cannot identify a dehyphenated role.
      section.set(row.index, {
        pending: pending || !!previous?.pending,
        wrappedRole:
          previous?.wrappedRole ||
          (first !== last &&
            !!rules.pdfAnonymousAssignment?.cellLabel?.test(match[0])),
      });
      cells.set(row.sectionId, section);
      lines.fill("", first, last + 1);
    }
  };
  checkLabels(false);
  if (visible.some((line) => line.endsWith("-"))) checkLabels(true);
}

// Locate surviving pieces independently, never searching inside a removed
// contact for a match. Only accept a complete mapping to the clean row.
function literalPieces(
  line: string,
  clean: ScrubTextResult,
  splitContacts: boolean,
  rules?: PiiProfileRules,
) {
  const { text, breakdown } = clean;
  const contacts = splitContacts && rules && sumPiiBreakdown(breakdown) > 0;
  if (!contacts && (!rules?.pdfLiteralEvidence || !breakdown.personalUrls)) {
    const column = line.indexOf(text);
    return column < 0 ? [] : [{ column, text, offset: 0 }];
  }
  const pieces: { column: number; text: string; offset: number }[] = [];
  let start = 0;
  let offset = 0;
  const take = (end: number) => {
    const part = line.slice(start, end);
    const literal = part.trim();
    const value = text.startsWith(literal, offset)
      ? literal
      : tidyAfterScrub(part);
    const column = part.indexOf(value);
    if (value && column >= 0) {
      pieces.push({ column: start + column, text: value, offset });
      offset += value.length + 1;
    }
  };
  if (contacts) {
    const cuts = [
      ...EMAIL_PATTERNS,
      ...(rules.personalUrlPatterns ?? []),
    ].flatMap((pattern) => [...line.matchAll(ensureGlobal(pattern))]);
    for (const { pattern, minimumDigits } of phonePatterns) {
      for (const match of line.matchAll(pattern)) {
        if (countPhoneDigits(match[0]) >= minimumDigits) cuts.push(match);
      }
    }
    for (const match of cuts.sort((a, b) => a.index - b.index)) {
      if (match.index >= start) take(match.index);
      start = Math.max(start, match.index + match[0].length);
    }
  } else {
    for (const pattern of rules.personalUrlPatterns ?? []) {
      for (const match of line.matchAll(ensureGlobal(pattern))) {
        take(match.index);
        start = match.index + match[0].length;
      }
    }
  }
  take(line.length);
  return pieces.map((p) => p.text).join(" ") === text ? pieces : [];
}

function redactedValueOffset(
  anchor: NonNullable<KeyValuePair["htmlValueAnchor"]>,
  rawLine: string | undefined,
  cleanLines: Map<string, CleanLine>,
  rules?: PiiProfileRules,
): number | undefined {
  if (!rawLine || anchor.column < 0 || anchor.column >= rawLine.length)
    return undefined;
  const lineStart =
    anchor.column === 0 ? 0 : rawLine.lastIndexOf("\n", anchor.column - 1) + 1;
  const cleanLine = cleanLines.get(`${anchor.lineIndex}:${lineStart}`);
  if (!cleanLine) return undefined;
  const lineEnd = rawLine.indexOf("\n", anchor.column);
  const end = lineEnd < 0 ? rawLine.length : lineEnd;
  if (cleanLine.text === rawLine.slice(lineStart, end)) {
    return cleanLine.offset + anchor.column - lineStart;
  }
  const suffix = scrubPiiText(rawLine.slice(anchor.column, end), rules).text;
  if (!suffix || !cleanLine.text.endsWith(suffix)) return undefined;
  return cleanLine.offset + cleanLine.text.length - suffix.length;
}

export type SanitizedDocumentResult = {
  document: StructuredDocument;
  breakdown: PiiRemovalBreakdown;
  totalRemoved: number;
  htmlTextAnchors?: Map<StructuredSection, HtmlSectionAnchors>;
  /** Contiguous source runs, expressed entirely in clean section offsets. */
  pdfTextRanges?: Map<StructuredSection, TextRange[]>;
  /** A detached title has no value. Repeated intact titles share a locator space. */
  pdfTitleStarts?: Map<StructuredSection, StructuredSection | null>;
  /** A scrubbed contact broke the continuous text of a retained PDF section. */
  interruptedPdfContact?: true;
  /** A possible qualification was withheld with private text. */
  interruptedPdfLanguage?: true;
  /** Resolve continuations once, without changing headings used in locators. */
  pdfLanguageSections?: Map<
    string,
    { continued: boolean; guarded: boolean; noticeStart?: number }
  >;
  /** Keep original field boundaries for interpretation, even when two
   * identical entries share one page-local coordinate system for citations. */
  pdfLanguageSources?: {
    sections: StructuredSection[];
    positions: Map<StructuredSection, { offset: number; ranges: TextRange[] }>;
  };
  /** Start offset of body text after an excluded repeated cover-title header. */
  pdfRunningHeaderOffsets?: Map<StructuredSection, number>;
  /** Complete, sanitized PDF declarations and coverage of the original spans. */
  pdfTitles?: PdfTitleEvidence;
  pdfDeclarations?: PdfDeclarations;
};

const RUNNING_TITLE_PLACEHOLDER_PATTERN =
  /^(?:n\/?a\.?|none|null|tbd|tba|n\.?\s*d\.?|-+|—+|\.+)$/i;

function resolveRunningHeaderOffsets(
  candidateHeader: string | undefined,
  candidates: ReadonlyMap<StructuredSection, number>,
  runningTitle: ConnectorExtractionProfile["pdfRunningTitle"],
  literalRules: PiiProfileRules["pdfLiteralEvidence"],
  pdfTitles: PdfTitleEvidence | undefined,
  pdfTextRanges: Map<StructuredSection, TextRange[]>,
): Map<StructuredSection, number> | undefined {
  if (
    !candidateHeader ||
    candidates.size === 0 ||
    !runningTitle ||
    !literalRules ||
    !pdfTitles ||
    pdfTitles.incomplete ||
    pdfTitles.citations.length === 0
  ) {
    return undefined;
  }
  const values = new Set(
    pdfTitles.citations.map(({ text }) => displayPdfTitle(text)),
  );
  if (values.size !== 1) return undefined;
  const accreditedTitle = [...values][0];
  if (
    accreditedTitle !== candidateHeader ||
    RUNNING_TITLE_PLACEHOLDER_PATTERN.test(accreditedTitle) ||
    matchesAny(accreditedTitle, runningTitle.placeholderPatterns)
  ) {
    return undefined;
  }
  const canCite = pdfLocatorCheck(pdfTextRanges);
  const hasAccreditedCover = pdfTitles.citations.some(
    ({ locator, text }) =>
      locator.page === 1 &&
      locator.section !== null &&
      literalRules.cover.test(locator.section) &&
      canCite(locator, text),
  );
  if (!hasAccreditedCover) return undefined;

  const excluded = new Map<StructuredSection, number>();
  for (const [section, bodyStart] of candidates) {
    if (
      section.heading === null ||
      !matchesAny(section.heading, runningTitle.excludeFromHeadings)
    ) {
      continue;
    }
    excluded.set(section, bodyStart);
    const ranges = pdfTextRanges.get(section);
    if (!ranges) continue;
    const clipped = ranges
      .map((range) => ({
        startOffset: Math.max(range.startOffset, bodyStart),
        endOffset: range.endOffset,
      }))
      .filter((range) => range.endOffset > range.startOffset);
    pdfTextRanges.set(section, clipped);
  }
  return excluded.size > 0 ? excluded : undefined;
}

/**
 * Applies Layer 2 (connector-declared PII sections and inline zones) and
 * Layer 3 (pattern scrubbing of emails, phones and personal URLs) over a
 * parsed StructuredDocument. Never returns or stores the removed PII values.
 */
export function sanitizeDocumentPii(
  rawDocument: StructuredDocument,
  rules?: PiiProfileRules,
  htmlTextAnchors?: ReadonlyMap<string, RawHtmlSectionAnchors>,
  literalPdfHeading?: RegExp,
  runningTitle?: ConnectorExtractionProfile["pdfRunningTitle"],
): SanitizedDocumentResult {
  const { pdfRunningHeaderCandidate, ...document } = rawDocument;
  const breakdown = emptyPiiBreakdown();
  breakdown.metadata = document.droppedMetadataCount;
  breakdown.sections = document.droppedPiiSectionsCount;
  breakdown.tableColumns = document.droppedPiiTableColumnsCount;
  breakdown.inlineZones = document.droppedPiiInlineZonesCount ?? 0;

  const cleanSections: StructuredSection[] = [];
  const notices = new Map<number | null, StructuredSection>();
  let priorAcademic: StructuredSection | undefined;
  let interruptedPdfLanguage = false;
  const pdfTextRanges = new Map<StructuredSection, TextRange[]>();
  const noticeHeadings = new Set<string>();
  const repeatedFields = new Map<StructuredSection, StructuredSection[]>();
  const pdfTitleStarts = new Map<StructuredSection, StructuredSection | null>();
  let priorTitle: { index: number; first: StructuredSection } | undefined;
  let priorField:
    | { index: number; first: StructuredSection; anchored: boolean }
    | undefined;
  const appendPublicNotices = (
    section: StructuredSection,
    noticeRows: ReadonlyMap<number, number>,
  ) => {
    for (const [row, line] of section.lines.entries()) {
      const first = noticeRows.get(row);
      if (first === undefined) continue;
      // Identical notices on one page need different offsets, not
      // identical anonymous locators. Each notice is a separate run.
      let notice = notices.get(section.page);
      if (!notice) {
        notice = {
          id: `${section.id}:notice:${row}`,
          page: section.page,
          selector: null,
          heading: null,
          path: [],
          lines: [],
          text: "",
          pairs: [],
        };
        notices.set(section.page, notice);
        cleanSections.push(notice);
        pdfTextRanges.set(notice, []);
      }
      if (notice.lines.length) notice.text += "\n";
      const startOffset = notice.text.length;
      notice.lines.push(line);
      notice.text += line;
      const ranges = pdfTextRanges.get(notice);
      const last = ranges?.at(-1);
      if (first !== row && last) last.endOffset = notice.text.length;
      else ranges?.push({ startOffset, endOffset: notice.text.length });
    }
  };
  let interruptedPdfContact = false;
  const runningHeaderCandidates = new Map<StructuredSection, number>();
  const cleanHtmlTextAnchors = htmlTextAnchors
    ? new Map<StructuredSection, HtmlSectionAnchors>()
    : undefined;
  let pendingPersonalValue = false;
  let repeatedTitle: string | undefined;
  const name: NameBoundary | undefined = rules?.pdfNameLabels
    ? {
        labels: rules.pdfNameLabels,
        suffix:
          document.format === "pdf" ? rules.pdfInlineNameSuffix : undefined,
        academicPrefix:
          document.format === "pdf" && rules.pdfInlineNameSuffix
            ? rules.pdfAcademicPrefix
            : undefined,
        prefix: rules.pdfNamePrefix,
        embeddedPrefix: rules.pdfEmbeddedNamePrefix,
        active: false,
        ambiguous: false,
      }
    : undefined;

  const isPiiSection = (section: StructuredSection) =>
    (section.heading !== null &&
      matchesAny(section.heading, rules?.sectionHeadingPatterns)) ||
    section.path.some((heading) =>
      matchesAny(heading, rules?.sectionHeadingPatterns),
    );
  const cleanPunctuation =
    document.format === "html"
      ? rules?.preserveCleanHtmlPunctuation
      : undefined;
  const literalRules =
    document.format === "pdf" ? rules?.pdfLiteralEvidence : undefined;
  const languageLine =
    document.format === "pdf" ? rules?.pdfLanguageLine : undefined;
  const pdfLanguageSections = languageLine
    ? new Map<string, { continued: boolean; guarded: boolean }>()
    : undefined;
  let staffHeading: string | null = null;
  // Once a staff block has begun, approval is scoped to a single field.
  // name.active controls row filtering inside it, not whether later fields
  // on this page or the next still require independent evidence.
  let guardFollowingFields = false;
  let languageSection = false;
  const cells = new Map<string, Map<number, PrivateCell>>();
  const assignmentSections = new Set<string>();
  const assignmentRules =
    document.format === "pdf" ? rules?.pdfAnonymousAssignment : undefined;
  if (assignmentRules) {
    let prevAssignment = false;
    for (const [index, section] of document.sections.entries()) {
      const prev = document.sections[index - 1];
      const matches =
        !!section.heading && assignmentRules.section.test(section.heading);
      const sameAsPrev =
        prevAssignment &&
        !!literalRules &&
        !!prev &&
        samePdfHeading(prev.heading, section.heading, literalRules);
      if (matches || sameAsPrev) {
        assignmentSections.add(section.id);
        prevAssignment = true;
      } else {
        prevAssignment = false;
      }
    }
  }
  const references =
    document.format === "pdf" && rules
      ? repeatedStaffReferences(document.sections, rules)
      : undefined;
  const privateHeadings = new Set<string>();
  const wrapped =
    name?.suffix && rules
      ? wrappedNameSuffixes(document.sections, name.suffix, rules)
      : undefined;
  const contacts =
    document.format === "pdf" && rules?.pdfWrappedContacts
      ? wrappedPdfContacts(
          document.sections,
          isPiiSection,
          literalRules && name
            ? (lines, rows) =>
                protectPdfRows(
                  lines,
                  rows,
                  cells,
                  literalRules.personalCell,
                  rules,
                  name,
                  breakdown,
                  assignmentSections,
                )
            : undefined,
          literalRules,
        )
      : undefined;

  if (contacts) {
    breakdown.emails += contacts.emails;
    breakdown.phones += contacts.phones;
    breakdown.inlineZones += contacts.withdrawnPrefixes;
  }

  const pdfTitles: PdfTitleEvidence | undefined = literalRules
    ? { citations: [], incomplete: false, rows: new Map() }
    : undefined;
  const pdfDeclarations: PdfDeclarations | undefined = literalRules
    ? { intact: new Map(), damaged: new Set(), codeRows: 0 }
    : undefined;
  for (const [
    sectionIndex,
    {
      pdfRoleEnds,
      pdfLineBreaks,
      pdfPersonalCells,
      pdfRunningHeaderRow0,
      ...section
    },
  ] of document.sections.entries()) {
    const previous = document.sections[sectionIndex - 1];
    const noticeRows = pdfNoticeRows(
      section.lines,
      rules?.pdfStaffNotice,
      pdfLineBreaks,
    );
    if (name) name.noticeRows = noticeRows;
    const inheritsProtectedField: boolean =
      guardFollowingFields &&
      !!previous &&
      (!section.headingOnPage ||
        previous.page !== section.page ||
        sameLanguageHeading(
          previous.heading,
          section.heading,
          rules?.pdfStaffHeadingGroups,
        ) ||
        !section.heading ||
        !rules?.pdfStaffFollowUp?.(
          section.heading,
          section.lines,
          previous.heading,
        ));
    if (name && guardFollowingFields) name.active = inheritsProtectedField;
    // The parser separates the heading from the value. Preserve the staff
    // boundary across this field just as for an inline language declaration.
    const field = name?.suffix && rules?.pdfGuardedLanguageField;
    const dedicated =
      field && section.heading && field.heading.test(section.heading);
    if (name && field) {
      const teaching = rules?.pdfGuardedTeachingField;
      name.guardedFieldValue = undefined;
      if (section.headingOnPage && dedicated)
        name.guardedFieldValue = field.value;
      else if (
        section.headingOnPage &&
        section.heading &&
        teaching?.heading.test(section.heading)
      )
        name.guardedFieldValue = teaching.value;
    }
    const reprinted =
      (literalRules &&
        previous &&
        samePdfHeading(previous.heading, section.heading, literalRules)) ||
      (name?.suffix &&
        name.active &&
        !!staffHeading &&
        !!section.heading &&
        sameLanguageHeading(
          staffHeading,
          section.heading,
          rules?.pdfLanguageHeadingGroups,
        ));
    const guard =
      (name?.assignment || name?.bareTutor) && rules?.pdfAnonymousAssignment;
    const canRetainAssignment = assignmentSections.has(section.id);
    const assignment =
      canRetainAssignment ||
      (section.heading &&
        matchesAny(section.heading, assignmentRules?.protectedHeadings))
        ? assignmentRules
        : undefined;
    // A broad field match cannot vouch for a new heading inside a private
    // continuation. Only inherit a long heading that already survived.
    const repeatedAssignment =
      guard &&
      section.heading &&
      (canRetainAssignment ||
        (assignment &&
          reprinted &&
          cleanSections.at(-1)?.id === previous?.id) ||
        guard.cover.test(section.heading));
    // An arbitrary Roman numeral cannot open a public section, including
    // when the next page inherits that same untrusted heading.
    const unknownHeading =
      guard?.nextSection &&
      section.heading &&
      !repeatedAssignment &&
      !guard.nextSection.test(section.heading);
    if (
      name &&
      section.headingOnPage &&
      !reprinted &&
      !name.guardedFieldValue &&
      (!name.active ||
        !rules?.pdfStaffBoundary ||
        (section.heading &&
          rules.pdfStaffBoundary(section.heading, section.lines))) &&
      !repeatedAssignment &&
      !unknownHeading
    ) {
      if (name.hiddenBeforeEnd || name.bareTutor === "corroborated") {
        name.ambiguous = true;
        name.hiddenBeforeEnd = false;
      }
      guardFollowingFields ||= name.active && !!rules?.pdfStaffBoundary;
      name.active = false;
      name.assignment = undefined;
      name.bareTutor = undefined;
    }
    const omitSection = () => {
      // Any private section can conceal a second course. Count label
      // hints without parsing or keeping the corresponding values.
      if (literalRules && pdfDeclarations) {
        const heading = section.heading ?? "";
        let hidden = Number(literalRules.codeHint.test(heading));
        for (const line of section.lines)
          if (literalRules.codeHint.test(line)) hidden++;
        if (hidden || literalRules.identification.test(heading)) {
          pdfDeclarations.codeRows += hidden;
          pdfDeclarations.withheldIdentification = true;
          pdfDeclarations.damaged.add("code");
        }
      }
      pendingPersonalValue = false;
      if (name) {
        if (name.hiddenBeforeEnd || name.bareTutor === "corroborated") {
          name.ambiguous = true;
          name.hiddenBeforeEnd = false;
          if (name.bareTutor) name.bareTutor = "ambiguous";
        }
        name.active = false;
      }
      breakdown.sections++;
    };
    if (unknownHeading && name) name.ambiguous = true;
    if (unknownHeading || isPiiSection(section)) {
      omitSection();
      if (document.format === "pdf" && rules?.pdfHiddenLanguage)
        interruptedPdfLanguage ||= section.lines.some(
          (line, row) =>
            !noticeRows.has(row) && rules.pdfHiddenLanguage?.(line),
        );
      // Retain only complete public notices. Never copy a staff heading,
      // pair, path or neighbouring row into the supplementary evidence.
      if (
        !unknownHeading &&
        document.format === "pdf" &&
        rules?.pdfStaffNotice
      ) {
        appendPublicNotices(section, noticeRows);
      }
      // A standalone staff label opens the same guard as an inline one.
      // Neither it nor a nested language field replaces the outer heading.
      if (name && field) name.active = true;
      continue;
    }
    if (name?.suffix && !dedicated) staffHeading = section.heading;

    if (languageLine && pdfLanguageSections) {
      const prior = priorAcademic;
      // The first page may contain only an alternative. Track its literal
      // ranges before a later page supplies the declaration.
      const grouped = !!rules?.pdfLanguageHeadingGroups?.some((group) =>
        group.test(section.heading ?? ""),
      );
      // Reprinting the heading between two complete values starts a new
      // declaration. An unfinished list still needs both original runs.
      const separateValues =
        dedicated &&
        field.value.test(prior?.lines.at(-1) ?? "") &&
        field.value.test(section.lines[0] ?? "");
      const continued =
        !!prior &&
        (!section.headingOnPage ||
          (section.page !== prior.page && !separateValues) ||
          (grouped && !dedicated)) &&
        !!sameLanguageHeading(
          prior.heading,
          section.heading,
          rules?.pdfLanguageHeadingGroups,
        );
      languageSection =
        grouped ||
        (languageSection && continued) ||
        languageLine(section.heading, section.text);
      const noticeStart = noticeRows.keys().next().value;
      pdfLanguageSections.set(section.id, {
        continued,
        guarded: !!(dedicated && name?.active),
        ...(noticeStart !== undefined &&
        noticeStart + noticeRows.size === section.lines.length
          ? { noticeStart }
          : {}),
      });
    }

    const preserveHeadingPunctuation = Boolean(
      cleanPunctuation &&
        section.heading !== null &&
        matchesAny(section.heading, cleanPunctuation.sectionHeadingPatterns),
    );
    const cleanHeading =
      section.heading !== null
        ? scrubPiiText(section.heading, rules)
        : { text: "", breakdown: emptyPiiBreakdown() };
    addPiiBreakdown(breakdown, cleanHeading.breakdown);
    if (preserveHeadingPunctuation && section.heading !== null) {
      cleanHeading.text = preserveCleanPunctuation(
        section.heading,
        cleanHeading,
      );
    }
    // A heading is also copied to locators, paths and inherited pages.
    // Check labels that start there and finish in the body before using it.
    if (
      literalRules &&
      cleanHeading.text &&
      !literalRules.cover.test(cleanHeading.text)
    ) {
      const edge = displayPdfTitle(
        [cleanHeading.text, scrubPiiText(section.text, rules).text].join("\n"),
      );
      const cell = literalRules.personalCell.exec(edge);
      if (
        literalRules.personalRole.test(cleanHeading.text) ||
        (cell && cell.index < cleanHeading.text.length)
      )
        privateHeadings.add(cleanHeading.text);
    }
    if (pdfPersonalCells?.heading) privateHeadings.add(cleanHeading.text);
    if (privateHeadings.has(cleanHeading.text)) {
      if (name) name.ambiguous = true;
      omitSection();
      continue;
    }

    const rawTextAnchors = htmlTextAnchors?.get(section.id);
    const contactLines = contacts?.maskedLines.get(section.id);
    const breaks = pdfLineBreaks && new Set(pdfLineBreaks);
    const titles = literalRules ? pdfTitleSpans(section, literalRules) : [];
    const intactRows = new Map<number, IntactRow>();
    const requirePdfRanges =
      (document.format === "pdf" && rules?.pdfTrackContactSpans) ||
      literalRules ||
      contactLines ||
      (document.format === "pdf" &&
        literalPdfHeading &&
        section.heading &&
        matchesAny(section.heading, [literalPdfHeading])) ||
      (assignment &&
        (pdfRoleEnds ||
          name?.assignment ||
          name?.bareTutor ||
          section.lines.some((line) =>
            isInlinePiiLine(line.trim(), [assignment.label]),
          )));
    const anchors: NonNullable<KeyValuePair["htmlValueAnchor"]>[] | undefined =
      requirePdfRanges ||
      name?.suffix ||
      languageLine ||
      rawTextAnchors ||
      section.pairs.some((pair) => pair.htmlValueAnchor)
        ? []
        : undefined;
    const lines = contactLines
      ? section.lines.map((line, index) => contactLines.get(index) ?? line)
      : section.lines;
    // Display joins (including dehyphenation) can produce a contact that
    // no individual row contained. Reject the declaration before building
    // clean rows, pairs or offsets, but still process pending name labels.
    const withheld = new Set<number>();
    if (document.format === "pdf" && section.heading && noticeRows.size) {
      // PDF locators identify a section by page and heading, without its
      // internal id. Keep the first heading and allocate later notices at
      // distinct page offsets. Leave neighbouring academic rows in place.
      const key = `${section.page}:${section.heading}`;
      if (noticeHeadings.has(key)) {
        appendPublicNotices(section, noticeRows);
        for (const row of noticeRows.keys()) withheld.add(row);
      } else noticeHeadings.add(key);
    }
    const titleRows = new Set<number>();
    for (const { first, last, prefix } of titles) {
      if (!literalRules) continue;
      const raw = lines
        .slice(first, last + 1)
        .join("\n")
        .slice(prefix);
      const value = displayPdfTitle(raw);
      const privateRole = hasPersonalTitle(raw, value, literalRules);
      const check = scrubPiiText(value, rules);
      for (let row = first; row <= last; row++) titleRows.add(row);
      if (!privateRole && !sumPiiBreakdown(check.breakdown)) continue;
      if (privateRole) breakdown.inlineZones++;
      addPiiBreakdown(breakdown, check.breakdown);
      if (name) name.ambiguous = true;
      for (let row = first; row <= last; row++) withheld.add(row);
    }
    if (name) {
      const personal = cells.get(section.id) ?? new Map<number, PrivateCell>();
      const inlinePrefixes = new Set(pdfPersonalCells?.inlinePrefixRows);
      // Only intact neighbours in this section can corroborate an enumeration.
      // This check never clears an existing mask or a pending name guard.
      const intact = (row: number) =>
        lines[row] === section.lines[row] && !personal.has(row)
          ? (lines[row] ?? "")
          : "";
      const academicPrefix = (row: number) => {
        const line = intact(row);
        return (
          !!line &&
          rules?.pdfAcademicPrefix?.(
            line,
            breaks?.has(row) ? "" : intact(row - 1),
            breaks?.has(row + 1) ? "" : intact(row + 1),
          )
        );
      };
      for (const row of pdfPersonalCells?.rows ?? []) {
        if (inlinePrefixes.has(row) && academicPrefix(row)) continue;
        name.ambiguous = true;
        if (!personal.has(row)) personal.set(row, { pending: true });
      }
      if (literalRules) {
        const tableLabels = new Set(pdfRoleEnds?.map((row) => row - 1));
        for (const [row, line] of lines.entries()) {
          if (personal.has(row) || titleRows.has(row)) continue;
          // A complete geometric proof also covers the centred activity
          // label. Never use it to reverse a contact mask or a personal cell.
          const original = section.lines[row] ?? "";
          const tutoring = assignment?.personalLabel?.test(original);
          if (tutoring && tableLabels.has(row) && line === original) continue;
          if (
            (tutoring &&
              (line !== original || !assignment?.label.test(line))) ||
            literalRules.standaloneRole.test(line) ||
            (assignment && hasNamePrefix(line, name) && !academicPrefix(row))
          ) {
            name.ambiguous = true;
            personal.set(row, { pending: false });
          }
        }
      }
      name.cells = personal;
      name.wrappedSuffixes = wrapped?.get(section.id);
    }
    const guardedHeading =
      name?.active &&
      rules?.pdfStaffBoundary &&
      (inheritsProtectedField || (section.headingOnPage && !reprinted)) &&
      !dedicated;
    const { kept, removed, count, awaitingValue } = stripInlinePiiLines(
      lines,
      rules?.inlineLabelPatterns,
      rules?.inlineLinePatterns,
      pendingPersonalValue && (!section.headingOnPage || reprinted),
      name,
      anchors,
      assignment
        ? {
            rules: assignment,
            canRetainAssignment,
            original: section.lines,
            breaks,
            roleEnds: pdfRoleEnds && new Set(pdfRoleEnds),
            tutoringCells:
              pdfPersonalCells?.tutoringRows &&
              new Set(pdfPersonalCells.tutoringRows),
          }
        : undefined,
      !literalRules && !section.headingOnPage ? repeatedTitle : undefined,
    );
    // Subtract only credited sentences from the already guarded rows.
    // Keep distinct literal source runs on either side of every omission.
    const mentions = references?.get(section.id);
    if (mentions && anchors && name) {
      for (let index = kept.length - 1; index >= 0; index--) {
        const origin = anchors[index];
        const line = kept[index];
        if (!origin || !line) continue;
        const spans = mentions.get(origin.lineIndex);
        if (!spans) continue;
        const original = section.lines[origin.lineIndex];
        if (original) removed.add(original);
        name.ambiguous = true;
        breakdown.inlineZones++;
        const parts: string[] = [];
        const origins: typeof anchors = [];
        let offset = 0;
        const keepUntil = (end: number) => {
          if (end <= offset) return;
          const slice = line.slice(offset, end);
          const part = slice.trim();
          if (!part) return;
          parts.push(part);
          origins.push({
            ...origin,
            column: origin.column + offset + slice.indexOf(part),
          });
        };
        if (original === line) {
          for (const span of spans.sort(
            (a, b) => a.startOffset - b.startOffset,
          )) {
            keepUntil(span.startOffset);
            offset = Math.max(offset, span.endOffset);
          }
          keepUntil(line.length);
        }
        kept.splice(index, 1, ...parts);
        anchors.splice(index, 1, ...origins);
      }
    }
    pendingPersonalValue = !!rules?.continueInlineAcrossPages && awaitingValue;
    if (guardedHeading && name && removed.size) name.ambiguous = true;
    if (guardedHeading && rules?.pdfHiddenLanguage)
      interruptedPdfLanguage ||= [...removed].some(rules.pdfHiddenLanguage);
    // Staff may interrupt an otherwise continuous academic section. Do not
    // cite across an omitted row or the missing end of a mixed row.
    // A language condition may continue on a page with no label or staff
    // rows. Even a single mailbox can interrupt its literal evidence.
    const trackPdf =
      requirePdfRanges || languageSection || (name?.suffix && removed.size > 0);
    breakdown.inlineZones += count;
    for (const index of contactLines?.keys() ?? []) {
      const original = section.lines[index];
      if (original !== undefined) removed.add(original);
    }
    const preserveSectionLines =
      preserveHeadingPunctuation && count === 0 && removed.size === 0;
    const preservedPairLines =
      cleanPunctuation &&
      !preserveHeadingPunctuation &&
      count === 0 &&
      removed.size === 0
        ? new Set(
            section.pairs.flatMap((pair) =>
              pair.htmlValueAnchor &&
              matchesAny(
                normalizePiiLabel(pair.label),
                cleanPunctuation.labelPatterns,
              )
                ? [pair.htmlValueAnchor.lineIndex]
                : [],
            ),
          )
        : undefined;
    const cleanLines: string[] = [];
    const origins: number[] = [];
    const ranges: TextRange[] = [];
    let detachedStart = false;
    let scrubbedContact = false;
    let previousEndLine = -2;
    let previousRow = -1;
    const cleanSourceLines = new Map<string, CleanLine>();
    let cleanOffset = 0;
    const academic =
      document.format === "pdf" ? rules?.pdfAcademicContinuation : undefined;
    // A terminal comma belongs to a condition only before an explicit
    // academic subject. A new heading is not a continuation. The lookahead
    // supplies no text and never authorizes retaining a removed row.
    const continuesCondition = (row: number) => {
      if (!academic?.heading.test(section.heading ?? "")) return false;
      const following = section.lines.slice(row + 1, row + 4);
      const next = document.sections[sectionIndex + 1];
      if (following.length < 3 && next && next.heading === section.heading)
        following.push(...next.lines.slice(0, 3 - following.length));
      return (
        academic.subject.test(following.join("\n")) ||
        academic.ordinalList?.test(
          [section.lines[row], ...following].join("\n"),
        )
      );
    };
    for (const [index, line] of kept.entries()) {
      const origin = anchors?.[index];
      if (origin && withheld.has(origin.lineIndex)) continue;
      const scrubbed = scrubPiiText(line, rules);
      addPiiBreakdown(breakdown, scrubbed.breakdown);
      if (rules?.pdfTrackContactSpans && sumPiiBreakdown(scrubbed.breakdown))
        scrubbedContact = true;
      if (
        preserveSectionLines ||
        (origin &&
          academic &&
          section.lines[origin.lineIndex] === line &&
          /(?:[\p{L}\p{N}]|\d\.),$/u.test(line) &&
          scrubbed.text === line.slice(0, -1) &&
          continuesCondition(origin.lineIndex)) ||
        (origin &&
          languageLine &&
          section.lines[origin.lineIndex] === line &&
          languageLine(section.heading, line, languageSection)) ||
        (origin && preservedPairLines?.has(origin.lineIndex))
      ) {
        scrubbed.text = preserveCleanPunctuation(line, scrubbed);
      }
      if (scrubbed.text.length > 0) {
        if (trackPdf && origin) {
          const row = origin.lineIndex;
          const sourceLine = section.lines[row];
          if (!cleanLines.length) {
            detachedStart =
              row !== 0 ||
              origin.column !== 0 ||
              !sourceLine?.startsWith(scrubbed.text);
          }
          // A terminal comma or hyphen in a wrapped title is lexical.
          // Preserve only that punctuation on otherwise unmodified rows.
          if (
            sourceLine === line &&
            /[\p{L}\p{N}][,-]$/u.test(line) &&
            scrubbed.text === line.slice(0, -1) &&
            !sumPiiBreakdown(scrubbed.breakdown) &&
            titles.some((s) => s.first <= row && row < s.last) &&
            !breaks?.has(row + 1) &&
            anchors?.[index + 1]?.lineIndex === row + 1 &&
            kept[index + 1] === section.lines[row + 1]
          )
            scrubbed.text = line;
          if (
            literalRules &&
            sourceLine === scrubbed.text &&
            sourceLine === line
          ) {
            intactRows.set(row, {
              index: cleanLines.length,
              text: scrubbed.text,
              offset: cleanOffset,
            });
          }
          // A redacted line, or even punctuation removed at a line break,
          // prevents a single literal citation spanning both sides.
          // Keep the entire binding notice independent of the field and
          // neighbouring notices, without changing its original line breaks.
          const splitContacts =
            languageSection ||
            (!!rules?.pdfTrackContactSpans &&
              !literalPdfHeading?.test(section.heading ?? ""));
          const pieces = literalPieces(line, scrubbed, splitContacts, rules);
          for (const piece of pieces) {
            const column = origin.column + piece.column;
            if (!sourceLine?.startsWith(piece.text, column)) continue;
            const startOffset = cleanOffset + piece.offset;
            const endOffset = startOffset + piece.text.length;
            const previous = ranges.at(-1);
            if (
              previous &&
              noticeRows.get(row) === noticeRows.get(row - 1) &&
              column === 0 &&
              !breaks?.has(row) &&
              previousEndLine + 1 === origin.lineIndex
            )
              previous.endOffset = endOffset;
            else ranges.push({ startOffset, endOffset });
            previousEndLine =
              column + piece.text.length === sourceLine.length
                ? origin.lineIndex
                : -2;
          }
        } else if (origin) {
          cleanSourceLines.set(`${origin.lineIndex}:${origin.column}`, {
            text: scrubbed.text,
            offset: cleanOffset,
          });
        }
        // The mask splits a physical row to protect both sides separately.
        // Keep a single space for display, without merging the source runs.
        if (literalRules && origin && previousRow === origin.lineIndex)
          cleanLines[cleanLines.length - 1] += ` ${scrubbed.text}`;
        else {
          cleanLines.push(scrubbed.text);
          if (literalRules && origin) origins.push(origin.lineIndex);
        }
        previousRow = origin?.lineIndex ?? -1;
        cleanOffset += scrubbed.text.length + 1;
      }
    }

    // PDF pairs trim the label and value independently of the source line.
    const removedPairLines = new Set(
      [...removed].map((line) => line.replace(/\s*:\s*/, ": ")),
    );
    const cleanPairs: KeyValuePair[] = [];
    const text = cleanLines.join("\n");
    for (const { htmlValueAnchor, pdfRow, ...pair } of section.pairs) {
      const label = normalizePiiLabel(pair.label);
      const firstValueLine = pair.value.split("\n", 1)[0];
      const pairLine = `${label}: ${pair.value}`;
      if (
        matchesAny(pairLine, rules?.inlineLinePatterns) ||
        isInlinePiiLine(pairLine, rules?.inlineLabelPatterns) ||
        removedPairLines.has(`${label}: ${firstValueLine}`)
      ) {
        continue;
      }
      const preservePair = Boolean(
        cleanPunctuation &&
          count === 0 &&
          removed.size === 0 &&
          matchesAny(label, cleanPunctuation.labelPatterns),
      );
      const scrubbedLabel = scrubPiiText(label, rules);
      const safeLabel = preservePair
        ? preserveCleanPunctuation(label, scrubbedLabel)
        : scrubbedLabel.text;
      const strippedValue = stripInlinePiiLines(
        pair.value.split("\n"),
        rules?.inlineLabelPatterns,
        rules?.inlineLinePatterns,
      );
      const safeValueText = strippedValue.kept.join("\n");
      const scrubbedVal = scrubPiiText(safeValueText, rules);
      if (
        preservePair &&
        strippedValue.count === 0 &&
        strippedValue.removed.size === 0
      ) {
        scrubbedVal.text = preserveCleanPunctuation(safeValueText, scrubbedVal);
      }
      // Avoid double-counting pattern removals that were already counted in `section.lines`.
      if (safeLabel && scrubbedVal.text) {
        // A redacted row cannot regenerate a pair from its old value. An
        // earlier occurrence of the same words is not evidence for the label.
        const row = pdfRow === undefined ? undefined : intactRows.get(pdfRow);
        if (pdfRow !== undefined && !row?.text.endsWith(scrubbedVal.text))
          continue;
        const offset = row
          ? row.offset + row.text.length - scrubbedVal.text.length
          : htmlValueAnchor &&
            redactedValueOffset(
              htmlValueAnchor,
              section.lines[htmlValueAnchor.lineIndex],
              cleanSourceLines,
              rules,
            );
        const verified =
          offset !== undefined && text.startsWith(scrubbedVal.text, offset);
        cleanPairs.push({
          ...pair,
          label: safeLabel,
          section: cleanHeading.text || null,
          value: scrubbedVal.text,
          ...(verified ? { valueOffset: offset } : {}),
        });
      }
    }

    if (
      pdfDeclarations ||
      cleanHeading.text ||
      text.length > 0 ||
      rawTextAnchors?.hasSectionLabel
    ) {
      const cleanSection = {
        ...section,
        heading: cleanHeading.text || null,
        path: section.path
          .map((h) => {
            const scrubbedHeading = scrubPiiText(h, rules);
            return cleanPunctuation &&
              matchesAny(h, cleanPunctuation.sectionHeadingPatterns)
              ? preserveCleanPunctuation(h, scrubbedHeading)
              : scrubbedHeading.text;
          })
          .filter(Boolean),
        lines: cleanLines,
        text,
        pairs: cleanPairs,
      };
      // An empty label whose entire value was private cannot supply
      // evidence or turn a fully withheld document into a non-empty one.
      const withheldTitle =
        !text &&
        removed.size > 0 &&
        section.heading &&
        rules?.pdfTitleHeading?.test(section.heading);
      if (!withheldTitle && (cleanHeading.text || text.length > 0)) {
        cleanSections.push(cleanSection);
        priorAcademic = cleanSection;
      }
      if (trackPdf) {
        pdfTextRanges.set(cleanSection, ranges);
        if (
          section.heading &&
          rules?.pdfTitleHeading?.test(section.heading) &&
          text
        ) {
          // A removed subject separates the heading from the remaining
          // prose. Retain the prose, but never classify it as a title.
          if (detachedStart) pdfTitleStarts.set(cleanSection, null);
          else if (
            section.headingOnPage &&
            !cleanPairs.length &&
            text === section.text &&
            ranges.length === 1 &&
            ranges[0]?.startOffset === 0 &&
            ranges[0].endOffset === text.length
          ) {
            const first = priorTitle?.first;
            if (
              first &&
              // An identical, independently verified title can also
              // recur after the syllabus. Keep the two source ranges
              // distinct and cite only the original declaration.
              (priorTitle?.index === sectionIndex - 1 ||
                rules.pdfStaffPair?.(
                  text,
                  cleanSection.heading ?? undefined,
                ) === "title") &&
              first.page === cleanSection.page &&
              first.heading === cleanSection.heading &&
              first.text === text
            ) {
              const group = repeatedFields.get(first) ?? [first];
              group.push(cleanSection);
              repeatedFields.set(first, group);
              priorTitle = { index: sectionIndex, first };
            } else priorTitle = { index: sectionIndex, first: cleanSection };
          }
        }
        // Each trailing notice independently delimits a complete declaration.
        // Repeated bare values have no such anchor and remain ambiguous.
        // A gap, different value or page breaks the run.
        const firstLine = cleanLines[0];
        if (
          field &&
          dedicated &&
          section.headingOnPage &&
          !cleanPairs.length &&
          firstLine &&
          firstLine === section.lines[0] &&
          field.value.test(firstLine) &&
          section.lines.length === 1 + noticeRows.size &&
          ranges.some(
            (r) => r.startOffset === 0 && r.endOffset === firstLine.length,
          )
        ) {
          const first = priorField?.first;
          if (
            first &&
            priorField?.index === sectionIndex - 1 &&
            priorField.anchored &&
            first.page === cleanSection.page &&
            first.heading === cleanSection.heading &&
            first.lines[0] === firstLine
          ) {
            const group = repeatedFields.get(first) ?? [first];
            group.push(cleanSection);
            repeatedFields.set(first, group);
            priorField = {
              index: sectionIndex,
              first,
              anchored: noticeRows.size > 0,
            };
          } else
            priorField = {
              index: sectionIndex,
              first: cleanSection,
              anchored: noticeRows.size > 0,
            };
        }
        // A public page header can already contain the very same notice
        // that will recur in staff text. Anonymous locators have no section
        // id. Allocate all such occurrences in one coordinate system.
        if (
          cleanSection.heading === null &&
          noticeRows.size &&
          !notices.has(section.page)
        )
          notices.set(section.page, cleanSection);
      }
      // Separate fields around a discarded role can remain intact. Only
      // mark a contact gap in the rows that actually fed the projection.
      if (
        trackPdf &&
        scrubbedContact &&
        text &&
        !ranges.some((r) => r.startOffset === 0 && r.endOffset === text.length)
      )
        interruptedPdfContact = true;
      if (pdfRunningHeaderRow0 && pdfRunningHeaderCandidate) {
        const row0 = intactRows.get(0);
        if (
          row0 &&
          row0.index === 0 &&
          row0.offset === 0 &&
          row0.text === pdfRunningHeaderCandidate
        ) {
          runningHeaderCandidates.set(
            cleanSection,
            cleanLines.length > 1 ? row0.text.length + 1 : text.length,
          );
        }
      }
      if (literalRules && pdfDeclarations)
        trackPdfDeclarations(
          pdfDeclarations,
          literalRules,
          section.lines,
          cleanSection,
          origins,
          intactRows,
        );
      if (literalRules && pdfTitles && titles.length) {
        // A page break cannot close a title in an inherited section.
        // Inspect the original edge before a removed row can expose a
        // later degree heading. We cannot cite across two pages.
        const next = document.sections[sectionIndex + 1];
        const first = next?.lines[0];
        const continues =
          next &&
          next.page !== section.page &&
          samePdfHeading(next.heading, section.heading, literalRules) &&
          (!first ||
            (!literalRules.titleBoundary(first, 0, next.lines) &&
              !literalRules.titleLabel.test(first)) ||
            contacts?.maskedLines.get(next.id)?.has(0) ||
            scrubPiiText(first, rules).text !== first);
        collectPdfTitles(
          pdfTitles,
          cleanSection,
          literalRules,
          titles,
          intactRows,
          breaks,
          continues ? section.lines.length - 1 : undefined,
        );
      }
      if (
        document.format === "pdf" &&
        section.id === document.sections[0]?.id &&
        section.page === 1 &&
        section.headingOnPage &&
        section.heading &&
        rules?.pdfAnonymousAssignment?.cover.test(section.heading) &&
        cleanLines[0] &&
        cleanLines[0] === section.lines[0] &&
        document.pages.length >= 3 &&
        document.pages.slice(1).every((page) => page.lines[0] === cleanLines[0])
      ) {
        repeatedTitle = cleanLines[0];
      }
      if (rawTextAnchors && cleanHtmlTextAnchors) {
        const offsets = new Map<number, HtmlTextAnchor>();
        for (const { lineIndex, column, ...anchor } of rawTextAnchors.blocks) {
          const offset = redactedValueOffset(
            { lineIndex, column },
            section.lines[lineIndex],
            cleanSourceLines,
            rules,
          );
          if (offset !== undefined) offsets.set(offset, anchor);
        }
        cleanHtmlTextAnchors.set(cleanSection, {
          blocks: offsets,
          hasSectionLabel: rawTextAnchors.hasSectionLabel,
          withinSection: rawTextAnchors.withinSection,
        });
      }
    }
  }

  if (name?.hiddenBeforeEnd || name?.bareTutor === "corroborated")
    name.ambiguous = true;

  const pdfRunningHeaderOffsets = resolveRunningHeaderOffsets(
    pdfRunningHeaderCandidate,
    runningHeaderCandidates,
    runningTitle,
    literalRules,
    pdfTitles,
    pdfTextRanges,
  );

  // Also sanitize page texts for PDFs so no raw PII remains in the returned document.
  const cleanPages = document.pages.map((page) => {
    const pageSections = cleanSections.filter(
      (s) => s.page === page.pageNumber,
    );
    const lines = pageSections.flatMap((s) =>
      s.heading ? [s.heading, ...s.lines] : s.lines,
    );
    return {
      pageNumber: page.pageNumber,
      lines,
      text: lines.join("\n"),
    };
  });

  // A repeated syllabus after a metadata row can have the same page,
  // heading and starting offset as its first occurrence. Keep the
  // anchor while consecutive copies share the same literal coordinates.
  if (rules?.pdfStaffPair && rules.pdfAcademicPrefix) {
    const anchors = new Map<string, StructuredSection>();
    for (const section of cleanSections) {
      if (!section.text || !section.heading) continue;
      const previous = anchors.get(section.heading);
      if (
        previous &&
        previous.page === section.page &&
        !section.pairs.length &&
        rules.pdfAcademicPrefix(section.text, "", "") &&
        (previous.text === section.text ||
          (previous.text.startsWith(`${section.text}\n`) &&
            ["code", "period", "credits"].includes(
              rules.pdfStaffPair(previous.lines[section.lines.length] ?? "") ??
                "",
            )))
      ) {
        const group = repeatedFields.get(previous) ?? [previous];
        group.push(section);
        repeatedFields.set(previous, group);
        continue;
      }
      anchors.set(section.heading, section);
    }
  }

  // Locators lack a section id. Allocate separate intervals for repeated
  // values without joining runs or changing the page text used for hashing.
  // The language reader still compares every source in its original context.
  const positions = new Map<
    StructuredSection,
    { offset: number; ranges: TextRange[] }
  >();
  const sections = !repeatedFields.size
    ? cleanSections
    : cleanSections.flatMap((section) => {
        if (positions.has(section)) return [];
        const group = repeatedFields.get(section);
        if (!group) return [section];
        const lines = group.flatMap((s) => s.lines);
        const projection = { ...section, lines, text: lines.join("\n") };
        const projected: TextRange[] = [];
        let offset = 0;
        for (const entry of group) {
          const ranges = pdfTextRanges.get(entry) ?? [];
          positions.set(entry, { offset, ranges });
          for (const range of ranges)
            projected.push({
              startOffset: offset + range.startOffset,
              endOffset: offset + range.endOffset,
            });
          pdfTextRanges.delete(entry);
          offset += entry.text.length + 1;
        }
        pdfTextRanges.set(projection, projected);
        if (section.heading && rules?.pdfTitleHeading?.test(section.heading))
          pdfTitleStarts.set(projection, section);
        return [projection];
      });

  return {
    ...(positions.size
      ? { pdfLanguageSources: { sections: cleanSections, positions } }
      : {}),
    ...(pdfTitles ? { pdfTitles } : {}),
    ...(pdfDeclarations ? { pdfDeclarations } : {}),
    ...(cleanHtmlTextAnchors ? { htmlTextAnchors: cleanHtmlTextAnchors } : {}),
    ...(pdfTextRanges.size ? { pdfTextRanges } : {}),
    ...(pdfTitleStarts.size ? { pdfTitleStarts } : {}),
    ...(interruptedPdfContact ? { interruptedPdfContact } : {}),
    ...(interruptedPdfLanguage ? { interruptedPdfLanguage } : {}),
    ...(pdfLanguageSections ? { pdfLanguageSections } : {}),
    ...(pdfRunningHeaderOffsets ? { pdfRunningHeaderOffsets } : {}),
    document: {
      ...document,
      ...(name?.ambiguous || contacts?.partial
        ? { ambiguousNameBoundary: true }
        : {}),
      pages: cleanPages,
      sections,
    },
    breakdown,
    totalRemoved: sumPiiBreakdown(breakdown),
  };
}
