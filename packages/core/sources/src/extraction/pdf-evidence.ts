import type {
  ExtractedFieldName,
  FragmentLocator,
  PiiProfileRules,
  StructuredSection,
} from "./types.ts";

type Rules = NonNullable<PiiProfileRules["pdfLiteralEvidence"]>;
type Range = Pick<FragmentLocator, "startOffset" | "endOffset">;
export type IntactRow = { index: number; offset: number; text: string };
export type PdfDeclarations = {
  intact: Map<StructuredSection, Set<number>>;
  damaged: Set<ExtractedFieldName>;
  codeRows: number;
  withheldIdentification?: boolean;
};

/** Count declarations independently of whether we can quote them.
 * A contact may conceal a label or reveal one when removed. Neither a
 * raw value nor a reconstructed value can vouch for the changed row. */
export function trackPdfDeclarations(
  evidence: PdfDeclarations,
  rules: Rules,
  raw: readonly string[],
  section: StructuredSection,
  origins: readonly number[],
  intact: ReadonlyMap<number, IntactRow>,
) {
  const codes = new Set<number>();
  const record = (line: string, row: number) => {
    const field = rules.declarationField(line);
    if (!field) return;
    if (field === "code") codes.add(row);
    if (!intact.has(row)) evidence.damaged.add(field);
  };
  raw.forEach(record);
  for (const [index, line] of section.lines.entries()) {
    const row = origins[index];
    if (row !== undefined && !intact.has(row)) record(line, row);
  }
  evidence.codeRows += codes.size;
  // A dangling label also casts doubt on a second code or a URL fallback.
  if (
    codes.size >
    section.pairs.filter(
      (p) => rules.declarationField(`${p.label}:`) === "code",
    ).length
  )
    evidence.damaged.add("code");
  evidence.intact.set(
    section,
    new Set(Array.from(intact.values(), (row) => row.offset)),
  );
}
type TitleSpan = {
  first: number;
  last: number;
  // Skip the label and its separator, including a possible line break.
  prefix: number;
};

/** Describe the declaration including its label, without copying its value. */
export function pdfTitleSpans(section: StructuredSection, rules: Rules) {
  const { lines, heading, page } = section;
  const cover = page === 1 && heading !== null && rules.cover.test(heading);
  const identification = heading
    ? rules.identification.test(heading)
    : page === 1;
  const spans: TitleSpan[] = [];
  if (!cover && !identification) return spans;

  let current: TitleSpan | undefined;
  for (const [index, line] of lines.entries()) {
    const label = rules.titleLabel.exec(line)?.[0];
    if (label) {
      current = {
        first: index,
        last: index,
        prefix: label === line ? line.length + 1 : label.length,
      };
      spans.push(current);
    } else if (rules.titleBoundary(line, index, lines)) {
      current = undefined;
    } else if (current) {
      current.last = index;
    }
  }
  // Never reinterpret a damaged declaration as an unlabelled cover.
  if (cover && !spans.length && lines.length) {
    const boundary = lines.findIndex(rules.titleBoundary);
    if (boundary !== 0)
      spans.push({
        first: 0,
        last: (boundary < 0 ? lines.length : boundary) - 1,
        prefix: 0,
      });
  }
  return spans;
}

export type PdfTitleEvidence = {
  citations: { text: string; locator: FragmentLocator }[];
  incomplete: boolean;
  rows: Map<StructuredSection, Set<number>>;
};

/** Both ends and every intervening row must survive at the same origin.
 * The only string returned is a slice of the sanitized document. */
export function collectPdfTitles(
  evidence: PdfTitleEvidence,
  section: StructuredSection,
  rules: Rules,
  original: TitleSpan[],
  intactRows: ReadonlyMap<number, IntactRow>,
  breaks: ReadonlySet<number> | undefined,
  openEnd: number | undefined,
) {
  const after = new Map(pdfTitleSpans(section, rules).map((s) => [s.first, s]));
  for (const { first, last, prefix } of original) {
    const start = intactRows.get(first);
    const end = intactRows.get(last);
    const span = start && after.get(start.index);
    if (
      last === openEnd ||
      !start ||
      !end ||
      !span ||
      span.prefix !== prefix ||
      span.last !== end.index ||
      end.index - start.index !== last - first
    ) {
      evidence.incomplete = true;
      continue;
    }
    let intact = true;
    for (let i = first + 1; i <= last; i++) {
      if (
        intactRows.get(i)?.index !== start.index + i - first ||
        breaks?.has(i)
      ) {
        intact = false;
        break;
      }
    }
    const startOffset = start.offset + prefix;
    const endOffset = end.offset + end.text.length;
    if (!intact || startOffset >= endOffset) {
      evidence.incomplete = true;
      continue;
    }
    const rows = evidence.rows.get(section) ?? new Set<number>();
    for (let i = start.index; i <= end.index; i++) rows.add(i);
    evidence.rows.set(section, rows);
    evidence.citations.push({
      text: section.text.slice(startOffset, endOffset),
      locator: {
        page: section.page,
        section: section.heading,
        selector: null,
        startOffset,
        endOffset,
      },
    });
  }
}

/** Locators do not store section IDs. Only continuous occurrences at the
 * exact page, heading and offsets count towards ambiguity. */
export function pdfLocatorCheck(
  ranges: ReadonlyMap<StructuredSection, Range[]>,
) {
  const groups = new Map<string, StructuredSection[]>();
  const key = (page: number | null, heading: string | null) =>
    JSON.stringify([page, heading]);
  for (const section of ranges.keys()) {
    const id = key(section.page, section.heading);
    const group = groups.get(id);
    if (group) group.push(section);
    else groups.set(id, [section]);
  }
  return (locator: FragmentLocator, text: string) => {
    const { page, section, startOffset, endOffset } = locator;
    if (page === null) return true; // URL evidence.
    let found = false;
    for (const source of groups.get(key(page, section)) ?? []) {
      if (
        source.text.slice(startOffset, endOffset) !== text ||
        !ranges
          .get(source)
          ?.some(
            (r) => r.startOffset <= startOffset && endOffset <= r.endOffset,
          )
      )
        continue;
      if (found) return false;
      found = true;
    }
    return found;
  };
}

export function displayPdfTitle(text: string) {
  return text.replace(/(?<=\p{L}-)\n(?=\p{L})/gu, "").replace(/\s+/gu, " ");
}

/** Rejoining a split word is a privacy check only, never a source of text
 * for a field or quote. An academic phrase cannot vouch for a second role. */
export function hasPersonalTitle(raw: string, value: string, rules: Rules) {
  const role = rules.personalRole.exec(value);
  if (!role)
    return (
      rules.personalRole.test(raw.replace(/-?\n/g, "")) ||
      rules.personalRole.test(raw.replace(/[\s-]+/g, ""))
    );
  const end = role.index + role[0].length;
  const tail = value.slice(end).trimStart();
  return (
    rules.personalRole.test(tail) ||
    rules.personalRole.test(tail.replace(/[\s-]+/g, "")) ||
    !rules.roleInProse(value.slice(0, end), tail)
  );
}
