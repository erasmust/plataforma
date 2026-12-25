import {
  createZipBudgetTracker,
  extractZipEntryWithBudget,
  indexZipArchive,
  MAX_ZIP_ARCHIVE_BYTES,
  MAX_ZIP_ENTRIES,
  MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES,
  MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES,
  type ZipEntryMetadata,
} from "./zip-reader.ts";

export const MAX_XLSX_SHEETS = 64;
export const MAX_XLSX_ROWS_PER_SHEET = 20_000;

export type XlsxReadErrorCode =
  "invalid_workbook" | "unsafe_xml" | "too_many_sheets" | "too_many_rows";

export class XlsxReadError extends Error {
  override name = "XlsxReadError";
  readonly code: XlsxReadErrorCode;

  constructor(code: XlsxReadErrorCode, message: string) {
    super(message);
    this.code = code;
  }
}

export type XlsxCellValueType =
  "string" | "number" | "boolean" | "error" | "empty";

export type XlsxCell = {
  /** Cell reference without sheet prefix, e.g. `"G26"`. */
  readonly ref: string;
  /** Uppercase Excel column letters, e.g. `"A"`..`"K"`. */
  readonly column: string;
  /** 0-based column index (`A` = 0, `K` = 10). */
  readonly columnIndex: number;
  /** 1-based Excel row number. */
  readonly rowNumber: number;
  /** Raw decoded cell text (numeric `"0"` preserved as `"0"`). */
  readonly value: string;
  readonly valueType: XlsxCellValueType;
};

export type XlsxRow = {
  readonly rowNumber: number;
  /** Map keyed by uppercase column letters (e.g. `"A"`, `"F"`, `"G"`). */
  readonly cells: ReadonlyMap<string, XlsxCell>;
};

export type XlsxSheet = {
  readonly name: string;
  readonly rows: readonly XlsxRow[];
  readonly mergedRanges: readonly string[];
};

export type ReadXlsxWorkbookOptions = {
  /** Optional allowlist of visible sheet names (case-insensitive match). */
  allowedSheets?: readonly string[];
  /** Optional allowlist of uppercase column letters (e.g. `["A", ..., "K"]`). */
  allowedColumns?: readonly string[];
  maxArchiveBytes?: number;
  maxEntries?: number;
  maxEntryBytes?: number;
  maxTotalBytes?: number;
  maxSheets?: number;
  maxRowsPerSheet?: number;
};

export type XlsxWorkbook = {
  readonly sheets: readonly XlsxSheet[];
  readonly skippedSheets: readonly string[];
  readonly hiddenSheets: readonly string[];
  /** Archive paths present in the ZIP that were never decompressed or read. */
  readonly strippedEntries: readonly string[];
  /** Subset of `strippedEntries` corresponding to PII/metadata/auxiliary parts. */
  readonly strippedPiiMetadataEntries: readonly string[];
};

const PII_OR_AUXILIARY_ENTRY_PATTERNS: readonly RegExp[] = [
  /^docprops\/core\.xml$/i,
  /^docprops\/custom\.xml$/i,
  /^customxml\//i,
  /^xl\/drawings\//i,
  /^xl\/comments\d*\.xml$/i,
  /^xl\/threadedcomments\//i,
  /^xl\/persons\//i,
  /^xl\/worksheets\/_rels\//i,
];

function isPiiOrAuxiliaryEntry(path: string): boolean {
  return PII_OR_AUXILIARY_ENTRY_PATTERNS.some((re) => re.test(path));
}

/** Converts Excel column letters (`"A"`..`"XFD"`) to a 0-based column index. */
export function columnLettersToIndex(letters: string): number {
  const upper = letters.trim().toUpperCase();
  if (!/^[A-Z]{1,3}$/.test(upper)) {
    throw new XlsxReadError(
      "invalid_workbook",
      `Invalid Excel column letters: "${letters}"`,
    );
  }
  let index = 0;
  for (let i = 0; i < upper.length; i++) {
    index = index * 26 + (upper.charCodeAt(i) - 64);
  }
  return index - 1;
}

/** Converts a 0-based column index (`0` = `"A"`, `10` = `"K"`) to Excel letters. */
export function indexToColumnLetters(index: number): string {
  if (!Number.isInteger(index) || index < 0) {
    throw new XlsxReadError(
      "invalid_workbook",
      `Invalid column index: ${String(index)}`,
    );
  }
  let n = index + 1;
  let result = "";
  while (n > 0) {
    const rem = (n - 1) % 26;
    result = String.fromCharCode(65 + rem) + result;
    n = Math.floor((n - 1) / 26);
  }
  return result;
}

/** Splits an Excel cell reference (`"G26"`) into column letters, index and row. */
export function parseCellReference(
  ref: string,
): { column: string; columnIndex: number; rowNumber: number } | null {
  const match = /^([A-Za-z]{1,3})(\d+)$/.exec(ref.trim());
  if (!match) return null;
  const column = (match[1] as string).toUpperCase();
  const rowNumber = Number.parseInt(match[2] as string, 10);
  if (!Number.isInteger(rowNumber) || rowNumber < 1) return null;
  return {
    column,
    columnIndex: columnLettersToIndex(column),
    rowNumber,
  };
}

function assertSafeXml(xml: string, partPath: string): void {
  if (/<!(?:DOCTYPE|ENTITY)\b/i.test(xml)) {
    throw new XlsxReadError(
      "unsafe_xml",
      `Disallowed XML declaration in "${partPath}"`,
    );
  }
}

function decodeXmlEntities(raw: string): string {
  const unescaped = raw.replace(
    /&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g,
    (full, entity: string) => {
      switch (entity) {
        case "amp":
          return "&";
        case "lt":
          return "<";
        case "gt":
          return ">";
        case "quot":
          return '"';
        case "apos":
          return "'";
        default: {
          const codePoint = entity.startsWith("#x")
            ? Number.parseInt(entity.slice(2), 16)
            : Number.parseInt(entity.slice(1), 10);
          if (
            !Number.isFinite(codePoint) ||
            codePoint < 0 ||
            codePoint > 0x10ffff
          ) {
            return full;
          }
          return String.fromCodePoint(codePoint);
        }
      }
    },
  );
  // Decode OOXML escaped control sequences such as `_x000D_` / `_x000A_`.
  return unescaped.replace(/_x([0-9A-Fa-f]{4})_/g, (_m, hex: string) => {
    const code = Number.parseInt(hex, 16);
    if (code === 0x000d || code === 0x000a || code === 0x0009) {
      return String.fromCharCode(code);
    }
    return code >= 0x20 ? String.fromCharCode(code) : "";
  });
}

function stripXmlNamespace(name: string): string {
  const colonIdx = name.indexOf(":");
  return colonIdx >= 0 ? name.slice(colonIdx + 1) : name;
}

function parseAttributes(attrSource: string): Record<string, string> {
  const attrs: Record<string, string> = {};
  let i = 0;
  const len = attrSource.length;

  while (i < len) {
    while (i < len && /\s/.test(attrSource[i] as string)) i++;
    if (i >= len) break;

    const nameStart = i;
    while (i < len && !/[\s=/>]/.test(attrSource[i] as string)) {
      i++;
    }
    const rawName = attrSource.slice(nameStart, i);
    if (!rawName) {
      i++;
      continue;
    }

    while (i < len && /\s/.test(attrSource[i] as string)) i++;
    if (attrSource[i] !== "=") continue;
    i++;
    while (i < len && /\s/.test(attrSource[i] as string)) i++;

    const quote = attrSource[i];
    if (quote !== '"' && quote !== "'") continue;
    i++;
    const valStart = i;
    const valEnd = attrSource.indexOf(quote, valStart);
    if (valEnd < 0) break;
    const rawValue = attrSource.slice(valStart, valEnd);
    i = valEnd + 1;

    const decoded = decodeXmlEntities(rawValue);
    attrs[rawName] = decoded;
    const localName = stripXmlNamespace(rawName);
    if (!(localName in attrs)) {
      attrs[localName] = decoded;
    }
  }

  return attrs;
}

type XmlElementSlice = {
  attrsRaw: string;
  innerXml: string;
  selfClosing: boolean;
};

function findTagEnd(xml: string, start: number): number {
  let quote: string | null = null;
  for (let i = start; i < xml.length; i++) {
    const ch = xml[i] as string;
    if (quote) {
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === '"' || ch === "'") {
      quote = ch;
    } else if (ch === ">") {
      return i;
    }
  }
  return -1;
}

/**
 * Linear O(n) scanner for top-level occurrences of an XML element by local name
 * (tolerant of optional namespace prefixes such as `<x:row>` or `<row>`).
 */
function scanElements(xml: string, localTagName: string): XmlElementSlice[] {
  const results: XmlElementSlice[] = [];
  let cursor = 0;
  const len = xml.length;

  while (cursor < len) {
    const lt = xml.indexOf("<", cursor);
    if (lt < 0) break;

    // Skip comments, CDATA and processing instructions.
    if (xml.startsWith("<!--", lt)) {
      const end = xml.indexOf("-->", lt + 4);
      cursor = end < 0 ? len : end + 3;
      continue;
    }
    if (xml.startsWith("<![CDATA[", lt)) {
      const end = xml.indexOf("]]>", lt + 9);
      cursor = end < 0 ? len : end + 3;
      continue;
    }
    if (xml.startsWith("<?", lt) || xml.startsWith("</", lt)) {
      const end = findTagEnd(xml, lt + 2);
      cursor = end < 0 ? len : end + 1;
      continue;
    }

    const gt = findTagEnd(xml, lt + 1);
    if (gt < 0) break;

    const tagContent = xml.slice(lt + 1, gt);
    const selfClosing = tagContent.endsWith("/");
    const trimmedHeader = selfClosing
      ? tagContent.slice(0, -1).trimEnd()
      : tagContent;

    const nameMatch = /^([A-Za-z_][\w.:-]*)/.exec(trimmedHeader);
    if (!nameMatch) {
      cursor = gt + 1;
      continue;
    }

    const fullTagName = nameMatch[1] as string;
    const localName = stripXmlNamespace(fullTagName);
    if (localName !== localTagName) {
      cursor = gt + 1;
      continue;
    }

    const attrsRaw = trimmedHeader.slice(fullTagName.length);
    if (selfClosing) {
      results.push({ attrsRaw, innerXml: "", selfClosing: true });
      cursor = gt + 1;
      continue;
    }

    // Walk forward until the matching closing tag at depth 0.
    let depth = 1;
    let searchPos = gt + 1;
    let closeStart = -1;
    let closeEnd = -1;

    while (searchPos < len && depth > 0) {
      const nextLt = xml.indexOf("<", searchPos);
      if (nextLt < 0) break;

      if (xml.startsWith("<!--", nextLt)) {
        const end = xml.indexOf("-->", nextLt + 4);
        searchPos = end < 0 ? len : end + 3;
        continue;
      }
      if (xml.startsWith("<![CDATA[", nextLt)) {
        const end = xml.indexOf("]]>", nextLt + 9);
        searchPos = end < 0 ? len : end + 3;
        continue;
      }

      const nextGt = findTagEnd(xml, nextLt + 1);
      if (nextGt < 0) break;

      if (xml.startsWith("</", nextLt)) {
        const closeName = xml.slice(nextLt + 2, nextGt).trim();
        if (stripXmlNamespace(closeName) === localTagName) {
          depth--;
          if (depth === 0) {
            closeStart = nextLt;
            closeEnd = nextGt + 1;
            break;
          }
        }
      } else if (!xml.startsWith("<?", nextLt)) {
        const innerHeader = xml.slice(nextLt + 1, nextGt);
        const isInnerSelfClosing = innerHeader.endsWith("/");
        const innerMatch = /^([A-Za-z_][\w.:-]*)/.exec(innerHeader);
        if (
          innerMatch &&
          !isInnerSelfClosing &&
          stripXmlNamespace(innerMatch[1] as string) === localTagName
        ) {
          depth++;
        }
      }

      searchPos = nextGt + 1;
    }

    if (closeStart < 0 || closeEnd < 0) {
      cursor = gt + 1;
      continue;
    }

    results.push({
      attrsRaw,
      innerXml: xml.slice(gt + 1, closeStart),
      selfClosing: false,
    });
    cursor = closeEnd;
  }

  return results;
}

/** Extracts text inside all `<t>` elements while ignoring `<rPh>` phonetic runs. */
function extractTextRuns(containerXml: string): string {
  // Strip phonetic run blocks (<rPh>...</rPh>) so Japanese/East-Asian ruby text is not duplicated.
  let cleaned = containerXml;
  for (const rph of scanElements(containerXml, "rPh")) {
    if (!rph.selfClosing && rph.innerXml.length > 0) {
      cleaned = cleaned.replace(rph.innerXml, "");
    }
  }
  const textParts: string[] = [];
  for (const t of scanElements(cleaned, "t")) {
    if (t.selfClosing) continue;
    textParts.push(decodeXmlEntities(t.innerXml));
  }
  return textParts.join("");
}

function parseSharedStringsXml(xml: string): string[] {
  assertSafeXml(xml, "xl/sharedStrings.xml");
  const strings: string[] = [];
  for (const si of scanElements(xml, "si")) {
    strings.push(si.selfClosing ? "" : extractTextRuns(si.innerXml));
  }
  return strings;
}

type WorkbookSheetRef = {
  name: string;
  relId: string | null;
  state: string;
  index: number;
};

function parseWorkbookXml(xml: string): WorkbookSheetRef[] {
  assertSafeXml(xml, "xl/workbook.xml");
  const sheets: WorkbookSheetRef[] = [];
  const elements = scanElements(xml, "sheet");
  for (let i = 0; i < elements.length; i++) {
    const el = elements[i] as XmlElementSlice;
    const attrs = parseAttributes(el.attrsRaw);
    const name = attrs.name?.trim();
    if (!name) continue;
    const relId = attrs["r:id"] ?? attrs.id ?? null;
    const state = (attrs.state ?? "visible").trim().toLowerCase();
    sheets.push({ name, relId, state, index: i + 1 });
  }
  return sheets;
}

function resolveWorkbookTargetPath(rawTarget: string): string | null {
  const normalized = rawTarget.replace(/\\/g, "/").trim();
  if (!normalized || normalized.includes("..")) return null;
  const resolved = normalized.startsWith("/")
    ? normalized.replace(/^\/+/, "")
    : normalized.startsWith("xl/")
      ? normalized
      : `xl/${normalized}`;
  // Restrict strictly to worksheet XML files inside `xl/worksheets/`.
  if (!/^xl\/worksheets\/[^/]+\.xml$/i.test(resolved)) return null;
  return resolved;
}

function parseWorkbookRelsXml(xml: string): Map<string, string> {
  assertSafeXml(xml, "xl/_rels/workbook.xml.rels");
  const rels = new Map<string, string>();
  for (const rel of scanElements(xml, "Relationship")) {
    const attrs = parseAttributes(rel.attrsRaw);
    const id = attrs.Id?.trim();
    const target = attrs.Target?.trim();
    const targetMode = (attrs.TargetMode ?? "").trim().toLowerCase();
    // Never follow external relationships.
    if (!id || !target || targetMode === "external") continue;
    const resolved = resolveWorkbookTargetPath(target);
    if (resolved) {
      rels.set(id, resolved);
    }
  }
  return rels;
}

function findEntryCaseInsensitive(
  entries: ReadonlyMap<string, ZipEntryMetadata>,
  targetPath: string,
): ZipEntryMetadata | null {
  const exact = entries.get(targetPath);
  if (exact) return exact;
  const lower = targetPath.toLowerCase();
  for (const [key, entry] of entries) {
    if (key.toLowerCase() === lower) return entry;
  }
  return null;
}

function parseWorksheetXml(
  xml: string,
  sheetName: string,
  partPath: string,
  sharedStrings: readonly string[],
  allowedColumnSet: ReadonlySet<string> | null,
  maxRows: number,
): XlsxSheet {
  assertSafeXml(xml, partPath);

  const mergedRanges: string[] = [];
  for (const merge of scanElements(xml, "mergeCell")) {
    const attrs = parseAttributes(merge.attrsRaw);
    if (attrs.ref?.trim()) {
      mergedRanges.push(attrs.ref.trim());
    }
  }

  // Only inspect `<sheetData>`, completely ignoring `<drawing>`, `<hyperlinks>`,
  // `<headerFooter>`, `<pageSetup>` and `<extLst>`.
  const sheetDataBlocks = scanElements(xml, "sheetData");
  const sheetDataXml = sheetDataBlocks[0]?.innerXml ?? "";

  const rows: XlsxRow[] = [];
  const rowElements = scanElements(sheetDataXml, "row");
  if (rowElements.length > maxRows) {
    throw new XlsxReadError(
      "too_many_rows",
      `Worksheet "${sheetName}" exceeds row limit (${rowElements.length} > ${maxRows})`,
    );
  }

  let fallbackRowNumber = 0;

  for (const rowEl of rowElements) {
    const rowAttrs = parseAttributes(rowEl.attrsRaw);
    const parsedRowNum = rowAttrs.r ? Number.parseInt(rowAttrs.r, 10) : NaN;
    const rowNumber =
      Number.isInteger(parsedRowNum) && parsedRowNum >= 1
        ? parsedRowNum
        : fallbackRowNumber + 1;
    fallbackRowNumber = rowNumber;

    if (rowEl.selfClosing || !rowEl.innerXml) continue;

    const cells = new Map<string, XlsxCell>();
    let fallbackColIndex = 0;

    for (const cellEl of scanElements(rowEl.innerXml, "c")) {
      const cellAttrs = parseAttributes(cellEl.attrsRaw);
      const parsedRef = cellAttrs.r ? parseCellReference(cellAttrs.r) : null;
      const columnIndex = parsedRef ? parsedRef.columnIndex : fallbackColIndex;
      const column = parsedRef
        ? parsedRef.column
        : indexToColumnLetters(columnIndex);
      const cellRow = parsedRef ? parsedRef.rowNumber : rowNumber;
      const ref = `${column}${cellRow}`;
      fallbackColIndex = columnIndex + 1;

      if (allowedColumnSet && !allowedColumnSet.has(column)) {
        continue;
      }

      if (cellEl.selfClosing || !cellEl.innerXml) {
        continue;
      }

      const cellType = (cellAttrs.t ?? "").trim();
      let value = "";
      let valueType: XlsxCellValueType = "empty";

      if (cellType === "inlineStr") {
        const isBlocks = scanElements(cellEl.innerXml, "is");
        const inner = isBlocks[0]?.innerXml ?? cellEl.innerXml;
        value = extractTextRuns(inner);
        valueType = value.length > 0 ? "string" : "empty";
      } else {
        const vBlocks = scanElements(cellEl.innerXml, "v");
        const vBlock = vBlocks[0];
        if (!vBlock || vBlock.selfClosing) {
          continue;
        }
        const rawV = decodeXmlEntities(vBlock.innerXml);
        if (cellType === "s") {
          const idx = Number.parseInt(rawV.trim(), 10);
          if (Number.isInteger(idx) && idx >= 0 && idx < sharedStrings.length) {
            value = sharedStrings[idx] as string;
            valueType = value.length > 0 ? "string" : "empty";
          }
        } else if (cellType === "str") {
          value = rawV;
          valueType = value.length > 0 ? "string" : "empty";
        } else if (cellType === "b") {
          const trimmed = rawV.trim();
          value =
            trimmed === "1" ? "TRUE" : trimmed === "0" ? "FALSE" : trimmed;
          valueType = value.length > 0 ? "boolean" : "empty";
        } else if (cellType === "e") {
          value = rawV.trim();
          valueType = value.length > 0 ? "error" : "empty";
        } else {
          // Numeric (`t="n"` or omitted `t`): preserve exact decimal string (`"0"` stays `"0"`).
          value = rawV.trim();
          valueType = value.length > 0 ? "number" : "empty";
        }
      }

      if (valueType === "empty") continue;

      cells.set(column, {
        ref,
        column,
        columnIndex,
        rowNumber: cellRow,
        value,
        valueType,
      });
    }

    if (cells.size > 0) {
      rows.push({ rowNumber, cells });
    }
  }

  return {
    name: sheetName,
    rows,
    mergedRanges,
  };
}

/**
 * Pure, deterministic OOXML `.xlsx` reader using only `node:zlib` (zero native
 * dependencies). Strictly inflates ONLY workbook/rels/sharedStrings and visible
 * allowed worksheet XML parts — `docProps/core.xml` (`creator`/`lastModifiedBy`),
 * `docProps/app.xml`, `customXml/`, `xl/drawings/`, comments and external
 * relationships are never decompressed or read (`FU-11`, `DOMINIO.md` §5.3).
 */
export function readXlsxWorkbook(
  bytes: Uint8Array,
  options: ReadXlsxWorkbookOptions = {},
): XlsxWorkbook {
  const index = indexZipArchive(bytes, {
    maxArchiveBytes: options.maxArchiveBytes ?? MAX_ZIP_ARCHIVE_BYTES,
    maxEntries: options.maxEntries ?? MAX_ZIP_ENTRIES,
  });

  const budget = createZipBudgetTracker({
    maxEntryBytes: options.maxEntryBytes ?? MAX_ZIP_ENTRY_UNCOMPRESSED_BYTES,
    maxTotalBytes: options.maxTotalBytes ?? MAX_ZIP_TOTAL_UNCOMPRESSED_BYTES,
  });

  const utf8Decoder = new TextDecoder("utf-8");
  const readPaths = new Set<string>();

  const readRequiredXml = (path: string): string => {
    const entry = findEntryCaseInsensitive(index.entries, path);
    if (!entry) {
      throw new XlsxReadError(
        "invalid_workbook",
        `Missing required XLSX part "${path}"`,
      );
    }
    readPaths.add(entry.path);
    const content = extractZipEntryWithBudget(bytes, entry, budget);
    return utf8Decoder.decode(content);
  };

  const readOptionalXml = (path: string): string | null => {
    const entry = findEntryCaseInsensitive(index.entries, path);
    if (!entry) return null;
    readPaths.add(entry.path);
    const content = extractZipEntryWithBudget(bytes, entry, budget);
    return utf8Decoder.decode(content);
  };

  const workbookXml = readRequiredXml("xl/workbook.xml");
  const sheetRefs = parseWorkbookXml(workbookXml);
  const maxSheets = options.maxSheets ?? MAX_XLSX_SHEETS;
  if (sheetRefs.length > maxSheets) {
    throw new XlsxReadError(
      "too_many_sheets",
      `Workbook exceeds maximum sheet count (${sheetRefs.length} > ${maxSheets})`,
    );
  }

  const relsXml = readOptionalXml("xl/_rels/workbook.xml.rels");
  const relsMap = relsXml
    ? parseWorkbookRelsXml(relsXml)
    : new Map<string, string>();

  const sharedStringsXml = readOptionalXml("xl/sharedStrings.xml");
  const sharedStrings = sharedStringsXml
    ? parseSharedStringsXml(sharedStringsXml)
    : [];

  const allowedSheetSet = options.allowedSheets
    ? new Set(options.allowedSheets.map((name) => name.trim().toUpperCase()))
    : null;
  const allowedColumnSet = options.allowedColumns
    ? new Set(options.allowedColumns.map((col) => col.trim().toUpperCase()))
    : null;

  const sheets: XlsxSheet[] = [];
  const skippedSheets: string[] = [];
  const hiddenSheets: string[] = [];
  const maxRowsPerSheet = options.maxRowsPerSheet ?? MAX_XLSX_ROWS_PER_SHEET;

  for (const sheetRef of sheetRefs) {
    if (sheetRef.state === "hidden" || sheetRef.state === "veryhidden") {
      hiddenSheets.push(sheetRef.name);
      continue;
    }

    if (
      allowedSheetSet &&
      !allowedSheetSet.has(sheetRef.name.trim().toUpperCase())
    ) {
      skippedSheets.push(sheetRef.name);
      continue;
    }

    const targetPath =
      (sheetRef.relId ? relsMap.get(sheetRef.relId) : undefined) ??
      `xl/worksheets/sheet${sheetRef.index}.xml`;

    const sheetXml = readOptionalXml(targetPath);
    if (!sheetXml) {
      skippedSheets.push(sheetRef.name);
      continue;
    }

    sheets.push(
      parseWorksheetXml(
        sheetXml,
        sheetRef.name,
        targetPath,
        sharedStrings,
        allowedColumnSet,
        maxRowsPerSheet,
      ),
    );
  }

  const strippedEntries = index.entryPaths
    .filter((entryPath) => !readPaths.has(entryPath))
    .sort();
  const strippedPiiMetadataEntries = strippedEntries.filter(
    isPiiOrAuxiliaryEntry,
  );

  return {
    sheets,
    skippedSheets,
    hiddenSheets,
    strippedEntries,
    strippedPiiMetadataEntries,
  };
}
