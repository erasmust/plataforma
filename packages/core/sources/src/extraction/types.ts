import type { HTMLElement } from "node-html-parser";
import type { StructuredTextItem } from "unpdf";

export type DocumentFormat = "html" | "pdf" | "xlsx";

export type XlsxExtractionOptions = {
  /** Visible worksheet names to include (omit to include all visible sheets). */
  allowedSheets?: readonly string[];
  /** Strict column allowlist (e.g. `["A", ..., "K"]`). Columns outside are discarded. */
  allowedColumns?: readonly string[];
};

export type ExtractedFieldName =
  | "code"
  | "title"
  | "credits"
  | "period"
  | "languages"
  | "contents"
  | "learningOutcomes";

export type FragmentField = ExtractedFieldName | "section";

export type KeyValuePair = {
  label: string;
  /** Path of the original term, which may be separate from its value. */
  labelSelector?: string | null;
  value: string;
  page: number | null;
  section: string | null;
  selector: string | null;
  /** Position in the parser's section lines before text redaction. */
  htmlValueAnchor?: { lineIndex: number; column: number };
  /** Transient origin of an inline PDF label, before redaction. */
  pdfRow?: number;
  /** Position of the value in the redacted section text, when verified. */
  valueOffset?: number;
};

export type StructuredPage = {
  pageNumber: number;
  lines: string[];
  text: string;
};

/** Transient evidence indexed by sanitized section and row, never by text. */
export type PdfRowEvidence = {
  intact: boolean;
  continued: boolean;
};
export type PdfRows = ReadonlyMap<StructuredSection, readonly PdfRowEvidence[]>;

export type StructuredSection = {
  id: string;
  heading: string | null;
  /** A PDF continuation may inherit its heading from a previous page. */
  headingOnPage?: boolean;
  /** Transient positions of roles at the end of a verified table cell. */
  pdfRoleEnds?: number[];
  /** Rows preceded by an excluded line. Discarded during sanitization. */
  pdfLineBreaks?: number[];
  /** Transient marker for a repeated top-margin header candidate on row 0. */
  pdfRunningHeaderRow0?: true;
  /** Private cell boundaries lost when the visual row is read as prose. */
  pdfPersonalCells?: {
    heading: boolean;
    rows: number[];
    tutoringRows?: number[];
    /** A possible honorific alone triggered the guard within one run of text. */
    inlinePrefixRows?: number[];
  };
  path: string[];
  page: number | null;
  selector: string | null;
  lines: string[];
  text: string;
  pairs: KeyValuePair[];
};

export type StructuredDocument = {
  format: DocumentFormat;
  pages: StructuredPage[];
  sections: StructuredSection[];
  droppedMetadataCount: number;
  droppedPiiSectionsCount: number;
  droppedPiiTableColumnsCount: number;
  droppedPiiInlineZonesCount?: number;
  /** A possible personal continuation was withheld without a structural end marker. */
  ambiguousNameBoundary?: boolean;
  /** A language subsection could not be separated from possible staff data. */
  withheldLanguageSubdivision?: true;
  /** A private HTML range contained a period that cannot be compared. */
  withheldPeriodDeclaration?: true;
  /** Transient candidate text for a repeated interior top-margin header. */
  pdfRunningHeaderCandidate?: string;
};

export type ExtractedCredits = {
  /** Exact decimal string normalized with a dot (e.g. "1.1", "4.35", "6"). Never a float. */
  value: string;
  /** Credit system declared by the issuer (e.g. "ECTS", "hp", "CFU", "CP"). */
  system: string;
  /** Original cleaned text from which credits were parsed. */
  raw: string;
};

export type ExtractedFields = {
  code: string | null;
  title: string | null;
  credits: ExtractedCredits | null;
  period: string | null;
  languages: string[];
  contents: string | null;
  learningOutcomes: string | null;
};

export type FragmentLocator = {
  page: number | null;
  section: string | null;
  selector: string | null;
  startOffset: number;
  endOffset: number;
};

export type HtmlTextAnchor = {
  selector: string | null;
  listSelector: string | null;
  itemSelector?: string | null;
  labeled?: boolean;
  /** Shared only by the literal nodes of a single label and its value. */
  labeledGroup?: object;
};

export type RawHtmlTextAnchor = HtmlTextAnchor & {
  lineIndex: number;
  column: number;
};

export type HtmlSectionAnchors = {
  blocks: ReadonlyMap<number, HtmlTextAnchor>;
  hasSectionLabel: boolean;
  withinSection?: boolean;
};

export type RawHtmlSectionAnchors = {
  blocks: RawHtmlTextAnchor[];
  hasSectionLabel: boolean;
  withinSection?: boolean;
};

/** Return a complete list, null for doubtful evidence, or undefined for unrelated text. */
export type HtmlLanguageParser = (
  text: string,
  label: string,
) => string | null | undefined;

export type HtmlLanguageDeclaration = {
  text: string;
  locator: FragmentLocator | null;
  /** Omit to use the literal. Use null for a qualifier without its own value. */
  value?: string | null;
  /** Context only, such as a writing requirement unrelated to instruction. */
  note?: boolean;
  reason?: "conditional_language" | "unstructured_language" | "placeholder";
};

export type ExtractedFragment = {
  field: FragmentField;
  text: string;
  locator: FragmentLocator;
  orderIndex: number;
};

export type PiiRemovalBreakdown = {
  metadata: number;
  sections: number;
  tableColumns: number;
  inlineZones: number;
  emails: number;
  phones: number;
  personalUrls: number;
};

export type PiiRemovalSummary = {
  totalRemoved: number;
  breakdown: PiiRemovalBreakdown;
};

export type QualityIssue = {
  field: ExtractedFieldName;
  reason: string;
};

export type QualityReport = {
  missingFields: ExtractedFieldName[];
  doubtfulFields: QualityIssue[];
  needsReview: boolean;
  reasons: string[];
  /** The capture contains multiple course cards and cannot be published as an edition. */
  privateCourseCatalogue?: true;
};

export type PrivateCourseCard = {
  code: string;
  title: string | null;
  quotes: { field: ExtractedFieldName; page: number; text: string }[];
  quality: QualityReport;
};

/** Optional structural guard. Only nodes accepted before and after redaction qualify. */
export type GuardedHtmlSelector = {
  css: string;
  accepts: (element: HTMLElement) => boolean;
  /** Use the preceding heading when HTML5 splits the matched block across siblings. */
  citePreviousHeading?: boolean;
};

export type SelectorMatch = {
  text: string;
  selector: string | null;
  section: string | null;
};

export type SoleCredit = { text: string; locator: FragmentLocator };

export type ParsedHtmlResult = {
  creditEvidenceInterrupted?: boolean;
  codeEvidenceInterrupted?: boolean;
  /** FU-09 only. Internal proof for one retained pair, never a public path. */
  courseCreditAnchor?: { pair: KeyValuePair; selector: string };
  document: StructuredDocument;
  /** FU-09 only. Include the plan in the general text, never in field decisions. */
  sectionsWithProgrammes?: StructuredSection[];
  checkCourseRows?: (clean: StructuredDocument) => QualityIssue | null;
  /** FU-09 only. A relative credit anchor cannot repair a damaged identity. */
  hasCreditIdentity?: (clean: StructuredDocument, sole?: SoleCredit) => boolean;
  checkCourseSections?: (clean: StructuredDocument) => {
    interrupted: Set<string>;
    fields: Set<ExtractedFieldName>;
    partial: boolean;
    evidence: StructuredDocument;
  };
  querySelectorAll: (selector: string | GuardedHtmlSelector) => SelectorMatch[];
  textAnchors?: Map<string, RawHtmlSectionAnchors>;
};

/**
 * Select by profile rule before parsing. A dedicated field can use "single"
 * (unit optional), while a mixed annotation requires "unit_required".
 * "with_workload" also permits parenthesized hours after a credit unit.
 * Reserve "equal_pair" for a dual label that explicitly warrants two
 * equivalent bare numbers. The slash alone never establishes equivalence.
 */
export type HtmlCreditFormat =
  "single" | "unit_required" | "with_workload" | "equal_pair";

export type HtmlCreditOptions = {
  htmlCreditFormat: HtmlCreditFormat;
  /** In summary rows each headed cell owns its label and value. */
  selfLabeledCell?: boolean;
  /** Exact ordinal metadata pair allowed beside a complete credit in the same row. */
  ordinalPeer?: { creditLabel: RegExp; label: string; value: string };
  /** Gate a mixed annotation or a "Title, amount" line. Never capture just a number. */
  creditMarker?: RegExp;
  /** For heading rules only. The first line must be the designated title
   * node or match a separately labelled title in this course's subtree. */
  titleEvidence?: {
    selector?: string;
    labelPattern?: RegExp;
    /** Additional unit evidence for a differently named adjacent translation. */
    translatedCreditMarker?: RegExp;
    /** Bound title continuations to their own block. A language marker
     * distinguishes a translated subtitle from ordinary "Label: value" prose. */
    blocks?: {
      selector: string;
      translated: string;
      /** A header may live inside a section, but may not cross into another. */
      scope: string;
      independent: string;
    };
  };
};

export type SubsectionRules = {
  /** A heading that may name a person or open another section. */
  unsafeHeading: (heading: string) => boolean;
  /** A line that may name a person. */
  unsafeLine: (line: string) => boolean;
};

export type FieldExtractionRule = Partial<HtmlCreditOptions> & {
  /** CSS selector (HTML only) matched against the scoped document root. */
  selector?: string | GuardedHtmlSelector;
  /** Matches the heading of a structured section and reads its body text. */
  sectionHeadingPattern?: RegExp;
  /**
   * Also read the headings nested under the matched one, each with its own
   * locator. Authors paste them inside a field, where they would end it early.
   */
  includeSubsections?: SubsectionRules;
  /** Track the heading's original first cell and inline code declarations together. */
  pdfInlineCode?: RegExp;
  /** Matches a key-value pair label or `Label: Value` line. */
  labelPattern?: RegExp;
  /** Apply valuePattern to the full redacted line, including embedded colons. */
  matchWholeLine?: boolean;
  /** Compare repeated declarations as sets. Keep literal quotes and abstain on conflict. */
  languageComparisonKey?: (name: string) => string;
  /** Require every credit declaration to match this format and agree numerically. */
  exactCreditPattern?: RegExp;
  /**
   * Credit extraction mode for sections or labels that may contain non-credit
   * figures such as exam durations (`credits` field only):
   * - `"unit_bound"`: extract only figures directly bound to a credit unit
   *   across line breaks; abstain and flag for review when missing or ambiguous.
   * - `"unit_bound_or_bare_number"`: accept a standalone numeric value (or
   *   range/placeholder) on a dedicated credit label, otherwise apply
   *   `"unit_bound"`.
   */
  creditEvidence?: "unit_bound" | "unit_bound_or_bare_number";
  /**
   * Query parameter read exclusively from the raw query string of
   * `ExtractionInput.sourceUrl` when the document omits an identifier.
   *
   * Locator offsets (`startOffset`, `endOffset`) always point inside that
   * parameter's raw value in `sourceUrl` (the exact literal substring when
   * unencoded, or the full raw percent-encoded value span when URL-encoded;
   * never the path or another query key). Conflicting duplicate parameters
   * fail closed and leave the field unasserted.
   */
  sourceUrlParam?: string;
  /** Optional regex applied to the matched text; capturing group 1 is returned if present. */
  valuePattern?: RegExp;
  /**
   * When true on a single-value field rule (such as a multi-line PDF cover
   * title), collapses internal line breaks on the structured field value while
   * preserving the literal fragment text and offsets.
   */
  collapseWhitespace?: boolean;
  /** Default credit system when the value omits an explicit unit (credits field only). */
  defaultCreditSystem?: string;
};

export type PiiProfileRules = {
  /** PDF tables may put a personal value on the page after its bare label. */
  continueInlineAcrossPages?: boolean;
  /** CSS selectors (HTML) for blocks containing faculty/staff personal data. */
  sectionSelectors?: string[];
  /** HTML elements whose privacy depends on their original attributes or text. */
  htmlPrivateElements?: GuardedHtmlSelector;
  /** Section heading patterns whose entire section must be discarded as PII. */
  sectionHeadingPatterns?: RegExp[];
  /** Bound staff redaction and independent academic headings by semantic HTML sections. */
  htmlSemanticSections?: boolean;
  /** Private subheadings that may also qualify an enclosing HTML language offer. */
  htmlAmbiguousLanguageStaffHeadings?: RegExp[];
  /** Table column header patterns (HTML) whose column cells must be discarded as PII. */
  tableColumnPatterns?: RegExp[];
  /** Explicit name fields in HTML, including wrapped values and TD headers. */
  htmlNameLabels?: RegExp[];
  /** Name labels written as the TH of their own row, with the name beside them. */
  htmlRowNameLabels?: RegExp[];
  /**
   * A line that can continue the name in a filled staff line, such as a surname
   * in the next paragraph. It is withheld and the guide goes to review.
   */
  htmlWrappedName?: {
    mayBeName: (line: string) => boolean;
    /** A line that starts a topic or another section, never a name. */
    independent: (line: string) => boolean;
    /**
     * Labels that can open a list of people, also from a heading. How a line
     * looks does not decide here: every one is withheld until `ends`, and only
     * after `maxLines` is it kept unless `mayBePerson`.
     */
    list?: {
      labels: RegExp[];
      /** Positive evidence of a topic or another section. */
      ends: (line: string) => boolean;
      maxLines: number;
      mayBePerson: (line: string) => boolean;
    };
  };
  /** Join complete name labels split across contiguous HTML paragraphs. */
  joinSplitNameLabels?: boolean;
  /** Evidence required to preserve a pair in a possible contact column. */
  htmlTeachingRows?: {
    labels: RegExp[];
    value: (text: string) => boolean;
  };
  /** Explicit PDF names whose separated values can span lines and pages. */
  pdfNameLabels?: RegExp[];
  /** Staff label and separator following other text in a PDF row. Requires pdfNameLabels. */
  pdfInlineNameSuffix?: RegExp;
  /** Teaching predicates whose agent may appear beyond a different header. */
  pdfStaffAttribution?: RegExp;
  /** Match complete, document-local teaching credits in academic prose. */
  pdfStaffReferences?: {
    honorific: RegExp;
    subject: RegExp;
    label: RegExp;
    source: RegExp;
  };
  /** Verify a labeled row before a separate, complete attribution. */
  pdfStaffPair?: (
    row: string,
    cellHeading?: string,
  ) => "code" | "title" | "period" | "credits" | null;
  /** Metadata headings or pair labels starting a whole intervening PDF cell. */
  pdfStaffCell?: RegExp;
  /** Also scan for staff clauses across interleaved metadata. This never licenses a row. */
  pdfStaffInterruption?: (
    line: string,
    firstRowHeading?: string,
    previous?: string,
  ) => boolean;
  /** A section title must still start at its original first row. */
  pdfTitleHeading?: RegExp;
  /** Full, standalone public notice allowed inside an otherwise private PDF section. */
  pdfStaffNotice?: RegExp;
  /** A heading alone need not end a staff list. Require a proven field. */
  pdfStaffBoundary?: (heading: string, lines: readonly string[]) => boolean;
  /** After an established field, a new label still needs an independent value. */
  pdfStaffFollowUp?: (
    heading: string,
    lines: readonly string[],
    previousHeading: string | null,
  ) => boolean;
  /** Translations of the same field do not certify a new section. */
  pdfStaffHeadingGroups?: RegExp[];
  /** Detect a possible teaching-language condition without retaining it. */
  pdfHiddenLanguage?: (line: string) => boolean;
  /** Track literal PDF runs even when a contact is removed without a staff label. */
  pdfTrackContactSpans?: boolean;
  /** A language heading inside a staff list certifies only its first, complete value. */
  pdfGuardedLanguageField?: { heading: RegExp; value: RegExp };
  /** A closed condition is public only under its own teaching heading. */
  pdfGuardedTeachingField?: { heading: RegExp; value: RegExp };
  /** Headings in each group can reprint the same section on a later page. */
  pdfLanguageHeadingGroups?: RegExp[];
  /** Keep original commas in wrapped, unredacted outcomes and topics. */
  pdfAcademicContinuation?: {
    heading: RegExp;
    subject: RegExp;
    ordinalList?: RegExp;
  };
  /** Preserve punctuation on intact language rows before joining a wrapped declaration. */
  pdfLanguageLine?: (
    heading: string | null,
    line: string,
    inLanguageSection?: boolean,
  ) => boolean;
  /** Inspect wrapped contact lines within a continuous PDF section. */
  pdfWrappedContacts?: boolean;
  /** Track literal ranges and validate complete title declarations before and after redaction. */
  pdfLiteralEvidence?: {
    cover: RegExp;
    identification: RegExp;
    /** A personal cell can follow academic text on the same visual row. */
    personalCell: RegExp;
    /** A role may be joined to the adjacent text even inside one PDF item. */
    personalRole: RegExp;
    standaloneRole: RegExp;
    roleInProse: (line: string, next: string) => boolean;
    /** A possible code label suffices to block attribution in a withheld section. */
    codeHint: RegExp;
    /** Identify a declaration even when the value must be discarded. */
    declarationField: (
      line: string,
    ) => "code" | "period" | "languages" | "credits" | undefined;
    titleLabel: RegExp;
    titleBoundary: (
      line: string,
      index: number,
      lines: readonly string[],
    ) => boolean;
  };
  /** Titles in wrapped personal values, including outside the syllabus. */
  pdfNamePrefix?: RegExp;
  /** Honorifics embedded after academic text within a single PDF item or line. */
  pdfEmbeddedNamePrefix?: RegExp;
  /** Positive evidence distinguishing academic notation from an honorific. */
  pdfAcademicPrefix?: (line: string, previous: string, next: string) => boolean;
  /** A bare role can introduce an impersonal assignment within a syllabus.
   * All three original lines must match in a single section on one page. */
  pdfAnonymousAssignment?: {
    /** Only this heading can authorize keeping an anonymous assignment. */
    section: RegExp;
    /** Additional extraction headings that need the same personal-value guards. */
    protectedHeadings?: RegExp[];
    cover: RegExp;
    /** A complete subsequent heading that ends a possible personal continuation. */
    nextSection?: RegExp;
    label: RegExp;
    /** A role with a possible value must also guard subsequent free text. */
    personalLabel?: RegExp;
    /** A bare colon label whose value spans until an independent topic or section. */
    barePersonalLabel?: RegExp;
    /** An explicit independent topic heading that closes a barePersonalLabel guard. */
    topicHeading?: (line: string) => boolean;
    /** A single explicitly labeled personal-name value immediately after barePersonalLabel. */
    corroboratedPersonalValue?: (line: string) => boolean;
    /** A role anywhere in a withheld cell must also guard subsequent free text. */
    cellLabel?: RegExp;
    /** A self-contained academic entry within an otherwise unresolved block. */
    independentActivity: (line: string, afterRow: boolean) => boolean;
    /** Number of following lines covered by a positive rowEnd proof. */
    verifiedTailLines: number;
    rowEnd?: (
      lines: readonly { text: string; x: number; y: number }[],
      index: number,
      items: readonly StructuredTextItem[],
    ) => boolean;
    opening: RegExp;
    closing: RegExp;
  };
  /** Inline label patterns (key-value pairs or `Label: value` lines) containing personal names. */
  inlineLabelPatterns?: RegExp[];
  /** Single-line inline PII patterns (e.g. space-delimited `LECTURER <Name>`) dropped without consuming the next line. */
  inlineLinePatterns?: RegExp[];
  /**
   * Respect HTML structural boundaries for inline PII fields and vertical
   * `<th>`/`<td>` key-value tables: keep vertical key-value tables for
   * row-level redaction, redact `<br>`-split values inside the same container,
   * and stop empty bare labels at container/cell boundaries.
   */
  htmlStructuredInlineFields?: boolean;
  /** Treat consecutive list items after a staff field as private until verified. */
  htmlStaffLists?: boolean;
  /** Complete method, independent topic and staff attribution at a line boundary. */
  htmlTeachingMethod?: { method: RegExp; topic: RegExp; attribution: RegExp };
  /** Personal directory or profile URL patterns to strip from text. */
  personalUrlPatterns?: RegExp[];
  /**
   * Keep source marginal punctuation in matching HTML sections and labelled
   * pairs only when no PII was removed and tidyAfterScrub is the sole change.
   */
  preserveCleanHtmlPunctuation?: {
    sectionHeadingPatterns: RegExp[];
    labelPatterns: RegExp[];
  };
};

export type ConnectorExtractionProfile = {
  /** Stable identifier for the connector extraction mapping (e.g. "syllabus-html-v1"). */
  profileId: string;
  /** Semantic version of the profile rules. */
  version: string;
  format: DocumentFormat;
  /** Fallback text encoding for HTML when neither headers nor meta charset declare one. */
  defaultEncoding?: "utf-8" | "iso-8859-1" | "windows-1252";
  /** Allow compacting embedded image data before applying the HTML parser limit. */
  compactInlineImages?: boolean;
  /** Locate citations on the original HTML5 tree without persisting attributes. */
  originalHtmlAnchors?: boolean;
  /** FU-03: cite a dedicated code only from its intact original element. */
  htmlLiteralCodeSelector?: string;
  /** Standalone HTML fields whose text cannot extend an adjacent credit value. */
  htmlCreditBoundaries?: { selector: string; rowLabels: RegExp[] };
  /** Check course identity only against intact, originally anchored table rows. */
  htmlCourseRows?: {
    labels: RegExp[];
    creditLabels: RegExp[];
    /** Additional programme annotations that do not supply extracted fields. */
    annotationLabels?: RegExp[];
    isProgrammeHeader: (row: HTMLElement) => boolean;
    /** Original rows eligible for the general text only, before redaction. */
    programmeRecords: (rows: readonly HTMLElement[]) => Set<HTMLElement>;
    teachingTables: (rows: readonly HTMLElement[]) => Set<HTMLElement>;
    containsContact: (text: string) => boolean;
    codeSelector: string;
    /** Compare complete identifiers for vetoes only. An absent label denotes a selector. */
    codeKey: (value: string, label?: string) => string | undefined;
    inspectCodes: (
      value: string,
      label?: string,
    ) => { codes: string[]; multiple: boolean };
    validate: (
      pairs: readonly KeyValuePair[],
      allowCodeOnly: boolean,
    ) => QualityIssue | null;
  };
  /** Optional CSS selector scoping HTML extraction (e.g. active language tab). */
  rootSelector?: string;
  /** Non-PII structural noise selectors (nav, breadcrumbs, footers) stripped before parsing. */
  excludeSelectors?: string[];
  /** CSS selectors (HTML) for non-h1..h6 elements acting as section headings. */
  headingSelectors?: string[];
  /** Dynamic noise lines (e.g. per-download signature footers or print dates) stripped before parsing. */
  excludeLinePatterns?: RegExp[];
  /** Paired running lines anchored by the PDF cover and repeated on every page. */
  pdfRepeatedMargins?: { coverHeading: RegExp; footer: RegExp };
  /** Repeated accredited cover title isolated in the top margin of interior PDF pages. */
  pdfRunningTitle?: {
    excludeFromHeadings: RegExp[];
    placeholderPatterns?: RegExp[];
  };
  /**
   * The closing sections of the template, which no field reads. Private rows
   * there are removed like anywhere else, but do not send the guide to review.
   */
  pdfUnreadTail?: {
    /** Complete headings, in order. Only the last one may be missing. */
    headings: RegExp[];
    /** A row that mentions tutoring and names nobody. */
    unnamedRow: RegExp;
  };
  /**
   * The part of the guide whose drawn tables are read cell by cell, between two
   * headings. The new order is kept only if the clean text has the same words
   * as the visual rows and no other field, quote or warning changes.
   */
  pdfCellTables?: { from: RegExp; to: RegExp };
  /** Two complete margin items at the left edge, before unrelated body text. */
  pdfSignaturePair?: { issuer: RegExp; stamp: RegExp };
  /** 1-based PDF page numbers to skip entirely as declared PII directories. */
  piiPages?: number[];
  /** Optional allowlist rules for deterministic XLSX workbook extraction. */
  xlsx?: XlsxExtractionOptions;
  /** Heading detection patterns for PDF text lines. */
  sectionHeadingPatterns?: RegExp[];
  pii?: PiiProfileRules;
  /** Nested headings in a syllabus or directory that only look like new sections. */
  isPdfTopic?: (
    activeHeading: string,
    line: string,
    beforeTopicEnd: boolean,
    previousLine: string,
  ) => boolean;
  /** A later structural heading can distinguish a topic from a trailing directory. */
  pdfTopicEndPattern?: RegExp;
  fields: Partial<Record<ExtractedFieldName, FieldExtractionRule[]>>;
  /** Fields whose absence or doubt triggers automatic `in_review`. */
  criticalFields?: ExtractedFieldName[];
  /** Values treated as empty/doubtful placeholders (e.g. "NA.", "TBD", "-"). */
  placeholderPatterns?: RegExp[];
  /** Additional conditional language phrasing specific to this source. */
  conditionalLanguagePattern?: RegExp;
  /** Offsets in one clean PDF section including inherited and reprinted pages,
   * joined with newlines. Adjacent blocks can qualify a dedicated field.
   * Omit the value span for a qualified or incomplete claim. */
  selectPdfLanguageDeclarations?: {
    /** A reprinted heading may start a new field inside a continued block. */
    startsNewField: (
      previous: StructuredSection,
      next: StructuredSection,
    ) => boolean;
    select: (
      heading: string | null,
      text: string,
      nextHeading?: string | null,
      previousHeading?: string | null,
      adjacent?: { previous: string | undefined; next: string | undefined },
    ) => {
      startOffset: number;
      endOffset: number;
      value?: {
        startOffset: number;
        endOffset: number;
        /** Profile-specific conjunction in a confirmed list, for projection only. */
        conjunction?: RegExp;
      };
    }[];
  };
  /** Quote a literal period only within an intact, single-page PDF section.
   * Keep the full value when the pattern cannot isolate a narrower span. */
  pdfPeriodEvidence?: {
    /** Detect a possible continuation, then delimit its calendar clauses
     * using the full context. The combined reading is never a citation. */
    continuation?: {
      opening: RegExp;
      calendarRanges: (reading: string) => { start: number; end: number }[];
    };
    heading: RegExp;
    /** Only this layout can leave a second half of the label in the value. */
    splitHeading: RegExp;
    valuePattern: RegExp;
    /** First offset after an interrupted field eligible for separate literal fragments. */
    supplementaryStart: (section: StructuredSection) => number;
  };
  /** Read and compare all HTML period declarations with original structural anchors. */
  periodEvidence?: {
    conditionalPattern?: RegExp;
    comparisonKey?: (text: string) => string;
  };
  /** Read and compare all HTML language declarations with original structural anchors. */
  collectLanguageEvidence?: boolean | HtmlLanguageParser;
  /** Select language declarations and qualifiers from sanitized HTML evidence. */
  selectHtmlLanguageDeclarations?: (
    document: StructuredDocument,
    anchors: ReadonlyMap<StructuredSection, HtmlSectionAnchors>,
    isPlaceholder: (text: string) => boolean,
  ) => HtmlLanguageDeclaration[];
  /** Whether to also emit clean section-level citable fragments alongside field fragments. */
  includeSectionFragments?: boolean;
  /** Require a complete physical PDF row for exact credits and private quotes. */
  pdfCreditRows?: {
    declaration: RegExp;
    continuations: RegExp[];
    /** First sanitized row of each subsequent course in a delimited catalogue. */
    courseBreaks: (
      document: StructuredDocument,
      rows: PdfRows,
    ) => ReadonlySet<PdfRowEvidence>;
  };
  /** Multi-course consultation only. null means a normal single-document extraction. */
  privateCourseCards?: (
    cleanDocument: StructuredDocument,
    rows: PdfRows,
  ) => PrivateCourseCard[] | null;
};

export type ExtractionInput = {
  bytes: Uint8Array;
  contentType?: string | null;
  /** Optional canonical capture URL for connectors whose official document omits a query-encoded identifier. */
  sourceUrl?: string | null;
};

export type ExtractionOutput = {
  extractorVersion: string;
  profileId: string;
  document: StructuredDocument;
  fields: ExtractedFields;
  fragments: ExtractedFragment[];
  pii: PiiRemovalSummary;
  qualityReport: QualityReport;
  privateCourseCards?: PrivateCourseCard[];
};
