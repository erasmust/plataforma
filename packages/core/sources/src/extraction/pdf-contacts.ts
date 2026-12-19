import type { PiiProfileRules, StructuredSection } from "./types.ts";

// Keep the whole Unicode mailbox, including combining marks. Only the
// separators in an address can bridge the whitespace inserted by the PDF.
const mailboxLocal = String.raw`[\p{L}\p{M}\p{N}.!#$%&'*+/=?^_\x60{|}~-]`;
const mailboxSeparator = String.raw`(?:@|\[(?:at|arroba)\]|\((?:at|arroba)\))`;
const dot = String.raw`[ \t\n]{0,3}(?:\.|\[dot\]|\(dot\))[ \t\n]{0,3}`;
const domainLabel = String.raw`[\p{L}\p{M}\p{N}-]`;
const domain = String.raw`(?:[\p{L}\p{M}\p{N}.-]{1,253}|${domainLabel}{1,63}\n${domainLabel}{1,63}(?:\.${domainLabel}{1,63})*)${dot}[\p{L}]{2,63}(?!${domainLabel})`;
export const PDF_MAILBOX = new RegExp(
  String.raw`(?<!${mailboxLocal})(?:mailto:)?(?:${mailboxLocal}{1,128}|"[^"\r\n]{1,128}")[ \t\n]{0,3}${mailboxSeparator}[ \t\n]{0,3}${domain}`,
  "giu",
);
const orphanMailbox = new RegExp(String.raw`^\s*@[ \t]*${domain}`, "u");
// A break inside a subdomain can leave a valid-looking address above
// another domain-shaped token. Never consume a second mailbox or prose.
const startsWithSeparator = new RegExp(`^\\s*${mailboxSeparator}`, "iu");
const domainContinuation =
  /^[\p{L}\p{M}\p{N}.-]{1,253}\.\p{L}{2,63}(?=$|\s|[,;:!?)]|\.(?:\s|$))/u;
const bareMailboxPart = new RegExp(`^${mailboxLocal}{1,128}$`, "u");
const mailboxLabel = /^(?:e-?mail|correo(?: electr[oó]nico)?)\s*[:：]?$/iu;
const phoneStart =
  /(?:\b(?:tel(?:[eé]fono)?|tfno|tlf|phone|mobile|m[oó]vil|fax|ext)\.?[ \t]*[:#]?[ \t]*|(?<![\p{L}\p{N}/])(?=\+|00[1-9]))(\(?\+?\d[\d \t().-]{0,25})$/iu;
const phoneLabel =
  /^(?:tel(?:[eé]fono)?|tfno|tlf|phone|mobile|m[oó]vil|fax|ext)\.?[ \t]*[:：#]$/iu;
const barePhoneStart = /^[6789]\d{2,7}$/u;
const barePhone = /^[6789]\d{8}$/u;
const groupedPhoneStart = /^\d{3}(?:[ .-]\d{2,3})?$/u;
const groupedPhone = /^\d{3}(?:[ .-]\d{3}[ .-]\d{3,4}|(?:[ .-]\d{2}){3})$/u;
const phoneTail = /^\(?\+?\d[\d \t().-]{0,25}(?!\d)/u;
const date = /^\d{4}[-/]\d{1,4}\b/u;

// Explicit labeled phone numbers, including a parenthesized country code.
const LABELED_PHONE_PATTERN =
  /\b(?:tel(?:[eé]fono)?|tfno|tlf|phone|mobile|m[oó]vil|fax|ext)\.?[ \t]*[:#]?[ \t]*(?:\(\+?\d{1,3}\)|\+?\d)[\d \t().-]{5,23}\d(?!\d)/gi;

// International phone numbers starting with +CC or 00CC followed by at least 7 digits.
const INTERNATIONAL_PHONE_PATTERN =
  /(?<![\w/])(?:\+|00[ \t]{0,3})[1-9]\d{0,2}(?:[ \t().-]{0,4}\d){7,13}(?!\w)/g;

// Grouped local phone numbers (9 to 12 digits in standard 2-3-2-2 / 3-3-3 / 3-2-2-2 blocks).
// Guarded by negative lookarounds so course codes (e.g. "S02-CSC-1SO-00036-00") and dates
// (e.g. "2026-12-01") are never falsely matched.
const GROUPED_LOCAL_PHONE_PATTERN =
  /(?<![A-Za-z0-9/-])(?:\d{3}[ .-]\d{3}[ .-]\d{3,4}|\d{2}[ .-]\d{3}(?:[ .-]\d{2}[ .-]\d{2}|[ .-]?\d{4})|\d{3}[ .-]\d{2}[ .-]\d{2}[ .-]\d{2})(?![A-Za-z0-9/-])/g;

export const phonePatterns = [
  { pattern: LABELED_PHONE_PATTERN, minimumDigits: 7 },
  { pattern: INTERNATIONAL_PHONE_PATTERN, minimumDigits: 8 },
  { pattern: GROUPED_LOCAL_PHONE_PATTERN, minimumDigits: 9 },
] as const;

export function countPhoneDigits(value: string) {
  return value.replace(/\D/g, "").length;
}

type Range = { start: number; end: number };
type ContactRow = {
  sectionId: string;
  index: number;
  text: string;
  ranges: Range[];
};

function redactPhone(rows: ContactRow[], index: number) {
  const row = rows[index];
  if (!row) return null;
  const start = phoneStart.exec(row.text);
  const labelOnly = phoneLabel.test(row.text);
  const number = start?.[1] ?? (labelOnly ? "" : row.text);
  const inferred = !start && !labelOnly;
  if (
    (inferred &&
      !groupedPhoneStart.test(number) &&
      !barePhoneStart.test(number)) ||
    row.ranges.some(({ end }) => end > (start?.index ?? 0))
  )
    return null;
  const international = /^\(?(?:\+|00)/.test(
    number || rows[index + 1]?.text || "",
  );
  const typicalLength = international ? 11 : 9;
  const maximum = international ? 15 : typicalLength;
  let digits = countPhoneDigits(number);
  let partial = inferred || digits >= typicalLength;
  const parts: { row: ContactRow; range: Range }[] = [];
  const values = [number];

  for (const tail of rows.slice(index + 1, index + 4)) {
    if (date.test(tail.text)) break;
    const value = phoneTail.exec(tail.text)?.[0].trimEnd();
    if (!value || tail.ranges.some(({ start }) => start < value.length)) break;
    const added = countPhoneDigits(value);
    if (digits + added > maximum) break;
    partial ||= digits >= typicalLength;
    digits += added;
    parts.push({ row: tail, range: { start: 0, end: value.length } });
    values.push(value);
    if (value !== tail.text || digits === maximum) break;
  }

  const valid = inferred
    ? groupedPhone.test(values.join(" ")) || barePhone.test(values.join(""))
    : digits >= typicalLength;
  if (parts.length === 0 || !valid) return null;
  row.ranges.push({ start: start?.index ?? 0, end: row.text.length });
  for (const part of parts) part.row.ranges.push(part.range);
  return { partial };
}

function redactSameLinePhones(row: ContactRow) {
  let phones = 0;
  for (const { pattern, minimumDigits } of phonePatterns) {
    for (const match of row.text.matchAll(pattern)) {
      const start = match.index;
      const end = start + match[0].length;
      if (
        countPhoneDigits(match[0]) >= minimumDigits &&
        !row.ranges.some((range) => start < range.end && range.start < end)
      ) {
        row.ranges.push({ start, end });
        phones++;
      }
    }
  }
  return phones;
}

function maskRanges(text: string, ranges: Range[]): string {
  let masked = "";
  let offset = 0;
  for (const { start, end } of ranges.sort((a, b) => a.start - b.start)) {
    if (end <= offset) continue;
    const from = Math.max(start, offset);
    // Keep source columns and separate text on either side of the removal.
    masked += `${text.slice(offset, from)}${" ".repeat(end - from - 1)}\n`;
    offset = end;
  }
  return masked + text.slice(offset);
}

function headingKey(text: string) {
  return text
    .toLowerCase()
    .normalize("NFD")
    .replace(/\p{M}/gu, "")
    .replace(/^([ivx]+(?:\.[ab])?)\s*(?:\.\s*)?(?:[-–—]\s*|\s+)/, "$1 ");
}

/** Reprints preserve pending contacts and do not close a title. */
export function samePdfHeading(
  left: string | null,
  right: string | null,
  rules?: PiiProfileRules["pdfLiteralEvidence"],
) {
  if (left === right) return true;
  if (!left || !right) return false;
  return (
    headingKey(left) === headingKey(right) ||
    !!(rules?.cover.test(left) && rules.cover.test(right))
  );
}

export function wrappedPdfContacts(
  sections: readonly StructuredSection[],
  omitSection: (section: StructuredSection) => boolean,
  protectRows?: (
    lines: string[],
    rows: readonly Pick<ContactRow, "sectionId" | "index">[],
  ) => void,
  rules?: PiiProfileRules["pdfLiteralEvidence"],
) {
  const maskedLines = new Map<string, Map<number, string>>();
  let partial = false;
  let emails = 0;
  let phones = 0;
  let withdrawnPrefixes = 0;
  let rows: ContactRow[] = [];

  function flush() {
    if (rows.length === 0) return;
    const text = rows.map((row) => row.text).join("\n");
    let rowIndex = 0;
    let offset = 0;
    for (const match of text.matchAll(PDF_MAILBOX)) {
      let row = rows[rowIndex];
      while (row && offset + row.text.length < match.index) {
        offset += row.text.length + 1;
        rowIndex++;
        row = rows[rowIndex];
      }
      if (!row) break;
      emails++;
      const column = match.index - offset;
      const previous = rows[rowIndex - 1];
      if (column === 0 && previous && bareMailboxPart.test(previous.text)) {
        // A bare row may be an academic term or the first part of the mailbox.
        previous.ranges.push({ start: 0, end: previous.text.length });
        withdrawnPrefixes++;
        partial = true;
      }
      const labeled = mailboxLabel.test(row.text.slice(0, column).trim());
      const parts = match[0].split("\n");
      if (parts.length > 1 && column > 0 && !labeled) partial = true;
      const next = rows[rowIndex + parts.length];
      if (next && text[match.index + match[0].length] === "\n") {
        const continuation = domainContinuation.exec(next.text);
        if (
          continuation &&
          !startsWithSeparator.test(next.text.slice(continuation[0].length))
        ) {
          next.ranges.push({ start: 0, end: continuation[0].length });
          partial = true;
        }
      }
      for (const [partIndex, part] of parts.entries()) {
        const partRow = rows[rowIndex + partIndex];
        if (!partRow || (partIndex > 0 && part.length === 0)) continue;
        const start = partIndex === 0 ? column : 0;
        partRow.ranges.push({
          start: partIndex === 0 && labeled ? 0 : start,
          end: start + part.length,
        });
      }
    }

    for (const [index, row] of rows.entries()) {
      // A section boundary can leave the explicit domain on its own. It
      // gives no evidence that the earlier section's last term was private.
      const orphan = orphanMailbox.exec(row.text);
      if (orphan && row.ranges.length === 0) {
        row.ranges.push({ start: 0, end: orphan[0].length });
        emails++;
        partial = true;
      }
      const phone = redactPhone(rows, index);
      if (phone) {
        phones++;
        partial ||= phone.partial;
      }
    }
    const masked = rows.map((row) => {
      phones += redactSameLinePhones(row);
      return row.ranges.length ? maskRanges(row.text, row.ranges) : row.text;
    });
    protectRows?.(masked, rows);
    for (const [index, row] of rows.entries()) {
      const line = masked[index];
      if (line === undefined || line === row.text) continue;
      const lines = maskedLines.get(row.sectionId) ?? new Map();
      lines.set(row.index, line);
      maskedLines.set(row.sectionId, lines);
    }
    rows = [];
  }

  let heading: string | null = null;
  for (const section of sections) {
    if (
      section.headingOnPage &&
      !samePdfHeading(heading, section.heading, rules)
    ) {
      flush();
      heading = section.heading;
    }
    if (omitSection(section)) {
      // Even an empty directory must break contact inference.
      flush();
      continue;
    }
    for (const [index, text] of section.lines.entries())
      rows.push({ sectionId: section.id, index, text, ranges: [] });
  }
  flush();

  return { maskedLines, partial, emails, phones, withdrawnPrefixes };
}
