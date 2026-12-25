import { normalizeLine } from "./text.ts";
import type {
  FieldExtractionRule,
  FragmentLocator,
  HtmlLanguageDeclaration,
  KeyValuePair,
  StructuredDocument,
  StructuredSection,
} from "./types.ts";

type Declaration = {
  text: string;
  qualifiers: string[];
  locator: FragmentLocator | null;
};

type Citation = Pick<Declaration, "text" | "locator">;

export function declarationTextKey(text: string): string {
  return text.replace(/\s+/g, " ").trim().toLowerCase();
}

function matches(value: string, pattern: RegExp): boolean {
  pattern.lastIndex = 0;
  return pattern.test(value);
}

const CONDITIONAL_LANGUAGE_PATTERN =
  /(?:\b(?:19|20)\d{2}\b|:|\b(?:except|unless|depends?|depending|conditional(?:ly)?|optional(?:ly)?|provisional(?:ly)?|(?:if|on|upon|at)\s+request(?:ed)?|if\s+(?:needed|required|necessary|enough)|semester|spring|autumn|fall|winter|summer|only\s+in|will\s+be)\b)/i;

export function isConditionalOrUnstructuredLanguage(
  raw: string,
  parsedParts: readonly string[],
): boolean {
  if (CONDITIONAL_LANGUAGE_PATTERN.test(raw)) return true;
  return parsedParts.some((part) => part.split(/\s+/).length > 3);
}

export function parseLanguagesList(raw: string): string[] {
  const parts = raw
    .split(/(?:,|;|\/|\||\band\b|\by\b)/i)
    .map((part) => normalizeLine(part))
    .filter((part) => part.length > 0);
  const seen = new Set<string>();
  const unique: string[] = [];
  for (const part of parts) {
    const key = part.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      unique.push(part);
    }
  }
  return unique;
}

function languageListKey(text: string): string {
  return JSON.stringify(
    [...new Set(parseLanguagesList(text).map(declarationTextKey))].sort(),
  );
}

export function resolveSelectedHtmlLanguages(
  citations: HtmlLanguageDeclaration[],
  isPlaceholder: (text: string) => boolean,
) {
  const values = citations.flatMap(({ text, value }) =>
    value === null ? [] : [value ?? text],
  );
  const present = values.filter((text) => !isPlaceholder(text));
  const reasons: string[] = [];
  if (
    (!present.length && values.length) ||
    citations.some(({ reason }) => reason === "placeholder")
  )
    reasons.push("placeholder");
  if (new Set(present.map(languageListKey)).size > 1)
    reasons.push("conflicting_values");
  if (citations.some(({ locator }) => !locator?.selector))
    reasons.push("unlocatable_evidence");
  for (const reason of ["conditional_language", "unstructured_language"]) {
    if (citations.some((citation) => citation.reason === reason))
      reasons.push(reason);
  }
  return {
    citations,
    reasons,
    reviewUnstructured: citations.some(
      ({ reason, note }) => reason === "unstructured_language" && !note,
    ),
    value: reasons.length === 0 ? (present[0] ?? null) : null,
  };
}

function locator(
  section: StructuredSection,
  text: string,
  startOffset: number,
  selector: string | null,
): FragmentLocator {
  return {
    page: section.page,
    section: section.heading,
    selector,
    startOffset,
    endOffset: startOffset + text.length,
  };
}

function labelCitation(
  section: StructuredSection,
  pair: KeyValuePair,
): Citation | null {
  if (pair.valueOffset === undefined) return null;
  // Match the exact prefix of this value, never an earlier occurrence of the label.
  const { text } = section;
  let end = pair.valueOffset;
  while (end > 0 && /\s/.test(text.charAt(end - 1))) end--;
  const separator = text.charAt(end - 1);
  if (/[:：|]/.test(separator)) end--;
  while (end > 0 && /[ \t]/.test(text.charAt(end - 1))) end--;
  const citationEnd = end;
  // A pipe separates cells, so a preceding colon belongs to the source label.
  if (separator === "|" && /[:：]/.test(text.charAt(end - 1))) {
    end--;
    while (end > 0 && /[ \t]/.test(text.charAt(end - 1))) end--;
  }
  const start = end - pair.label.length;
  if (start < 0 || text.slice(start, end) !== pair.label) return null;
  let boundary = start;
  while (boundary > 0 && /[ \t]/.test(text.charAt(boundary - 1))) boundary--;
  if (boundary > 0 && !/[\n|]/.test(text.charAt(boundary - 1))) return null;
  const literal = text.slice(start, citationEnd);
  return {
    text: literal,
    locator: locator(section, literal, start, pair.labelSelector ?? null),
  };
}

function headingCitation(
  section: StructuredSection,
  heading: string,
): Citation {
  return {
    text: heading,
    locator: {
      ...locator(section, heading, 0, section.selector),
      // These offsets refer to the selected heading itself, outside its section body.
      section: null,
    },
  };
}

/** A heading that merely wraps labeled values does not declare them twice. */
function isWrapped(section: StructuredSection, pairs: KeyValuePair[]): boolean {
  if (
    pairs.length === 0 ||
    pairs.some(({ valueOffset }) => valueOffset === undefined)
  )
    return false;
  let end = 0;
  for (const pair of pairs) {
    const start = pair.valueOffset ?? 0;
    const label = section.text
      .slice(end, start)
      .trim()
      .replace(/^\||[:：|]$/g, "")
      .trim();
    if (label !== pair.label) return false;
    end = start + pair.value.length;
  }
  return section.text.slice(end).trim().length === 0;
}

export function resolveHtmlDeclarations(
  document: StructuredDocument,
  rules: FieldExtractionRule[],
  options: {
    field: "period" | "languages";
    comparisonKey?: (text: string) => string;
    conditionalPattern?: RegExp;
    isPlaceholder: (text: string) => boolean;
  },
) {
  const labeled: Declaration[] = [];
  const details: Declaration[] = [];
  const conditionalLabels: Citation[] = [];
  let missingQualifier = false;
  const citedAncestors = new Map<string, Citation>();
  let ancestors: { section: StructuredSection; heading: string }[] = [];
  const { field, conditionalPattern } = options;
  const isCondition = (text: string) =>
    !!conditionalPattern && matches(text, conditionalPattern);
  for (const section of document.sections) {
    const { heading, text } = section;
    ancestors = ancestors.filter(
      ({ section: { path } }) =>
        path.length < section.path.length &&
        path.every((part, index) => section.path[index] === part),
    );
    const detailHeading =
      heading &&
      rules.some(
        ({ sectionHeadingPattern }) =>
          sectionHeadingPattern && matches(heading, sectionHeadingPattern),
      )
        ? heading
        : null;
    const pairs = section.pairs.filter(({ label }) =>
      rules.some(
        ({ labelPattern }) => labelPattern && matches(label, labelPattern),
      ),
    );
    for (const pair of pairs) {
      labeled.push({
        text: pair.value,
        qualifiers: detailHeading ? [pair.label, detailHeading] : [pair.label],
        locator:
          pair.valueOffset === undefined
            ? null
            : locator(section, pair.value, pair.valueOffset, pair.selector),
      });
      if (isCondition(pair.label)) {
        const citation = labelCitation(section, pair);
        if (citation) conditionalLabels.push(citation);
        if (!citation?.locator?.selector) missingQualifier = true;
      }
    }
    const hasDetail = detailHeading && text && !isWrapped(section, pairs);
    if (hasDetail) {
      details.push({
        text,
        qualifiers: [detailHeading],
        locator: locator(section, text, 0, section.selector),
      });
    }
    if (pairs.length > 0 || hasDetail) {
      for (const { section: ancestor, heading: qualifier } of ancestors) {
        if (!citedAncestors.has(ancestor.id)) {
          citedAncestors.set(ancestor.id, headingCitation(ancestor, qualifier));
        }
      }
    }
    if (detailHeading && isCondition(detailHeading)) {
      ancestors.push({ section, heading: detailHeading });
    }
  }

  const declarations = [...labeled, ...details];
  const present = declarations.filter(
    ({ text }) => !options.isPlaceholder(text),
  );
  const comparisonKey =
    field === "languages"
      ? languageListKey
      : (options.comparisonKey ?? declarationTextKey);
  const keys = new Set(present.map(({ text }) => comparisonKey(text)));
  const conditional =
    citedAncestors.size > 0 ||
    declarations.some(
      ({ text, qualifiers }) =>
        (field === "languages" &&
          isConditionalOrUnstructuredLanguage(
            text,
            parseLanguagesList(text),
          )) ||
        [text, ...qualifiers].some(isCondition),
    );
  const reasons: string[] = [];
  if (present.length === 0 && declarations.length > 0)
    reasons.push("placeholder");
  if (keys.size > 1) reasons.push("conflicting_values");
  if (
    missingQualifier ||
    present.some(({ locator }) => !locator?.selector) ||
    [...citedAncestors.values()].some(({ locator }) => !locator?.selector)
  )
    reasons.push("unlocatable_evidence");
  if (conditional)
    reasons.push(
      field === "period" ? "conditional_period" : "conditional_language",
    );
  return {
    citations: [
      ...declarations,
      ...conditionalLabels,
      ...citedAncestors.values(),
    ],
    reasons,
    value: reasons.length === 0 ? (present[0]?.text ?? null) : null,
  };
}
