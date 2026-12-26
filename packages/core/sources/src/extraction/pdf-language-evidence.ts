import { declarationTextKey, parseLanguagesList } from "./html-declarations.ts";
import { pdfLocatorCheck } from "./pdf-evidence.ts";
import type { SanitizedDocumentResult } from "./pii.ts";
import type {
  ConnectorExtractionProfile,
  FragmentLocator,
  StructuredDocument,
  StructuredSection,
} from "./types.ts";

type SelectDeclarations = NonNullable<
  ConnectorExtractionProfile["selectPdfLanguageDeclarations"]
>;

/** Read the whole declaration before deciding whether a language is certain.
 * The joined text is for interpretation only. Quotes come from page-local
 * source runs and must identify exactly one clean section. */
export function resolvePdfLanguages(
  parsed: StructuredDocument,
  sanitized: SanitizedDocumentResult,
  { select, startsNewField }: SelectDeclarations,
) {
  const ranges = sanitized.pdfTextRanges;
  const canCite = pdfLocatorCheck(ranges ?? new Map());
  const originals = new Map(parsed.sections.map((s, i) => [s.id, i]));
  // Supplementary notices are citable but cannot introduce a field or
  // separate a teaching condition from an adjacent language declaration.
  const sources = sanitized.pdfLanguageSources;
  const sections = (sources?.sections ?? sanitized.document.sections).filter(
    (s) => originals.has(s.id),
  );
  const retained = new Set(sections.map((s) => s.id));
  const citations: { text: string; locator: FragmentLocator }[] = [];
  const values = new Map<string, string[]>();
  const reasons = new Set<string>();
  if (sanitized.interruptedPdfLanguage) reasons.add("unlocatable_evidence");

  for (let index = 0; index < sections.length; ) {
    const previousHeading = sections[index - 1]?.heading;
    const first = sections[index++];
    if (!first) break;
    const pages = [first];
    while (index < sections.length) {
      const next = sections[index];
      const previous = sections[index - 1];
      if (
        !next ||
        !previous ||
        !sanitized.pdfLanguageSections?.get(next.id)?.continued ||
        (next.headingOnPage && startsNewField(previous, next))
      )
        break;
      pages.push(next);
      index++;
    }
    // Exclude only an intact, trailing public notice. A gap or another
    // declaration after the notice cannot close a language field.
    const last = pages.at(-1) ?? first;
    const notice = sanitized.pdfLanguageSections?.get(last.id)?.noticeStart;
    const source = originals.get(last.id);
    const beforeNotice =
      notice !== undefined &&
      source !== undefined &&
      parsed.sections[source]?.text === last.text
        ? last.lines.slice(0, notice).join("\n")
        : undefined;
    const text = pages
      .map((s) => (s === last ? (beforeNotice ?? s.text) : s.text))
      .join("\n");
    const declarations = select(
      first.heading,
      text,
      sections[index]?.heading,
      previousHeading,
      {
        previous: sections[index - pages.length - 1]?.text,
        next: sections[index]?.text,
      },
    );
    if (!declarations.length) continue;

    // A continuation lost at a staff boundary can hide a qualification
    // even on the page after an apparently complete declaration.
    const interrupted =
      sanitized.document.ambiguousNameBoundary &&
      pages.some((page) => {
        const source = originals.get(page.id);
        return (
          sanitized.pdfLanguageSections?.get(page.id)?.guarded ||
          source === undefined ||
          parsed.sections[source]?.text !== page.text
        );
      });

    let offset = 0;
    const runs = pages.flatMap((section) => {
      const base = offset;
      offset += section.text.length + 1;
      return (
        sources?.positions.get(section)?.ranges ??
        ranges?.get(section) ??
        []
      ).map(({ startOffset, endOffset }) => ({
        section,
        base,
        start: base + startOffset,
        end: base + endOffset,
      }));
    });
    const cite = (
      section: StructuredSection,
      startOffset: number,
      endOffset: number,
    ) => {
      const quote = section.text.slice(startOffset, endOffset);
      const base = sources?.positions.get(section)?.offset ?? 0;
      const locator = {
        page: section.page,
        section: section.heading,
        selector: null,
        startOffset: base + startOffset,
        endOffset: base + endOffset,
      };
      if (section.page === null || !canCite(locator, quote)) {
        reasons.add("unlocatable_evidence");
        return;
      }
      citations.push({ text: quote, locator });
    };

    for (const { startOffset, endOffset, value } of declarations) {
      const intact = runs.find(
        (r) => r.start <= startOffset && endOffset <= r.end,
      );
      // An unpunctuated end is meaningful only if it is also the source end.
      // Scrubbing a suffix (or the next row) can remove a trailing comma.
      const sourceIndex = intact && originals.get(intact.section.id);
      const next =
        sourceIndex === undefined
          ? undefined
          : parsed.sections[sourceIndex + 1];
      const declaration = text.slice(startOffset, endOffset);
      const closed =
        /\.$/.test(declaration) ||
        (sourceIndex !== undefined &&
          (intact?.section === last && beforeNotice !== undefined
            ? beforeNotice
            : parsed.sections[sourceIndex]?.text
          )?.endsWith(declaration) &&
          (!next || (next.headingOnPage && retained.has(next.id))));
      if (value && intact && closed && !interrupted) {
        const literal = text.slice(value.startOffset, value.endOffset);
        const languages = parseLanguagesList(
          value.conjunction ? literal.replace(value.conjunction, ",") : literal,
        );
        const key = JSON.stringify(languages.map(declarationTextKey).sort());
        if (!values.has(key)) values.set(key, languages);
        cite(
          intact.section,
          value.startOffset - intact.base,
          value.endOffset - intact.base,
        );
        continue;
      }
      reasons.add(value ? "unlocatable_evidence" : "conditional_language");
      // Separate page-local citations cannot prove that the entire
      // alternative was captured in one continuous source run.
      if (!intact) reasons.add("unlocatable_evidence");
      let cursor = startOffset;
      for (const run of runs) {
        const start = Math.max(run.start, startOffset);
        const end = Math.min(run.end, endOffset);
        if (start >= end) continue;
        if (text.slice(cursor, start).trim())
          reasons.add("unlocatable_evidence");
        cite(run.section, start - run.base, end - run.base);
        cursor = end;
      }
      if (text.slice(cursor, endOffset).trim())
        reasons.add("unlocatable_evidence");
    }
  }
  if (values.size > 1) reasons.add("conflicting_values");
  return {
    languages: reasons.size ? [] : (values.values().next().value ?? []),
    citations,
    reasons,
  };
}
