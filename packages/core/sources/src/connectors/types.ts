import type {
  ConnectorExtractionProfile,
  DocumentFormat,
} from "../extraction/types.ts";
import type { FetchSourceInput, FetchSourceResult } from "../fetcher.ts";
import type { ContentNormalizer } from "../normalizer.ts";
import type { SourceRecord } from "../repository.ts";

export type OriginConnectorId = "urjc-guias-pdf" | "uam-sigma-html";

export type DestinationConnectorId =
  | "brno-fit-html"
  | "jonkoping-syllabus-html"
  | "bergen-uib-html"
  | "pazmany-itk-pdf"
  | "agh-sylabus-html"
  | "tu-dresden-pdf"
  | "polimi-scheda-html"
  | "lodz-sylabus-html";

export type OfferConnectorId = "uam-eps-offer-xlsx";

export type ConnectorId =
  OriginConnectorId | DestinationConnectorId | OfferConnectorId;

export type ConnectorFetchOptions = Omit<
  FetchSourceInput,
  | "sourceId"
  | "normalizer"
  | "requireGuidePdf"
  | "requestPolicy"
  | "method"
  | "requestUrl"
  | "requestBody"
  | "requestHeaders"
>;

export type SourceConnector<TId extends string = ConnectorId> = {
  readonly id: TId;
  readonly kind?: "guide" | "offer";
  readonly format: DocumentFormat;
  readonly defaultMinIntervalSeconds: number;
  readonly defaultBaseUrl: string;
  readonly legalNoticeUrl: string;
  readonly blockedHosts?: readonly string[];
  readonly normalizer: ContentNormalizer;
  readonly extractionProfile: ConnectorExtractionProfile;
  fetch(
    source: SourceRecord,
    options?: ConnectorFetchOptions,
  ): Promise<FetchSourceResult>;
};

export type OfferCellLocator = {
  sheet: string;
  cell: string;
};

export type OfferRowLocator = {
  sheet: string;
  rowNumber: number;
  /** Exact A1 range covering whitelisted columns, e.g. `"GCID!A26:K26"`. */
  range: string;
};

export type OfferFootnote = {
  /** Normalized marker such as `"*"`, `"1"`, `"2"`, or `null` for an unmarked sheet note. */
  marker: string | null;
  text: string;
  locator: OfferCellLocator;
};

export type OfferSheetWarningCode =
  | "missing_header_row"
  | "unexpected_header"
  | "academic_year_missing"
  | "academic_year_mismatch"
  | "ambiguous_slots_value"
  | "ambiguous_months_value"
  | "ambiguous_full_year_only"
  | "language_certificate_footnote_ref"
  | "unresolved_footnote_ref"
  | "unrecognized_row"
  | "pii_scrubbed_in_cell"
  | "no_offer_rows";

export type OfferSheetWarning = {
  sheet: string;
  rowNumber: number | null;
  cell: string | null;
  code: OfferSheetWarningCode;
  message: string;
};

export type ParsedOfferRow = {
  sheetName: string;
  rowNumber: number;
  locator: OfferRowLocator;
  country: string | null;
  erasmusCode: string;
  universityName: string;
  partnerCentre: string | null;
  iscedArea: string | null;
  /** Exact decimal string when scalar (e.g. `"5"`, `"10"`, `"4.5"`), never float. */
  monthsExact: string | null;
  /** Cleaned raw text of the months column (preserved even when non-scalar, e.g. `"5 / 10"`). */
  monthsRaw: string | null;
  /** Explicit integer slot count (`0` preserved as `0`); empty cell preserved as `null` (unknown). */
  undergraduateSlots: number | null;
  undergraduateSlotsRaw: string | null;
  /** Explicit integer slot count (`0` preserved as `0`); empty cell preserved as `null` (unknown). */
  masterSlots: number | null;
  masterSlotsRaw: string | null;
  teachingLanguages: readonly string[];
  teachingLanguageRaw: string | null;
  languageCertificateRaw: string | null;
  languageCertificateFootnoteRefs: readonly string[];
  /** `true` if explicitly full-year only, `false` if explicit no, `null` when empty/unknown. */
  fullYearOnly: boolean | null;
  fullYearOnlyRaw: string | null;
  observations: string | null;
  footnoteRefs: readonly string[];
  resolvedFootnotes: readonly OfferFootnote[];
  fieldLocators: Readonly<Record<string, string>>;
};

export type ParsedOfferSheet = {
  sheetName: string;
  titleBanner: string | null;
  /** Normalized `"YYYY-YY"` academic year extracted from the sheet banner, or `null`. */
  academicYear: string | null;
  academicYearRaw: string | null;
  academicYearLocator: string | null;
  headerRowNumber: number | null;
  headers: Readonly<Record<string, string>>;
  rows: readonly ParsedOfferRow[];
  footnotes: readonly OfferFootnote[];
  warnings: readonly OfferSheetWarning[];
};

export type ParseOfferWorkbookOptions = {
  /** Expected academic year (`"2027-28"` or `"2027/28"`). Mismatches trigger review warnings. */
  expectedAcademicYear?: string;
  /** Optional override of visible sheet names to parse. */
  allowedSheets?: readonly string[];
};

export type ParsedOfferWorkbook = {
  connectorId: OfferConnectorId;
  sheets: readonly ParsedOfferSheet[];
  skippedSheets: readonly string[];
  hiddenSheets: readonly string[];
  academicYearsDetected: readonly string[];
  piiRemovedCount: number;
  /** Archive paths of excluded metadata/auxiliary entries (never their contents). */
  strippedPackageEntries: readonly string[];
  /** Archive paths of excluded metadata/PII entries (`docProps/core.xml`, `customXml/`, etc.). */
  strippedPiiMetadataEntries: readonly string[];
  warnings: readonly OfferSheetWarning[];
  needsReview: boolean;
};

export type OfferDiscoveryCandidate = {
  title: string;
  url: string;
  academicYear: string | null;
  linkText: string;
};

export type OfferSourceConnector<
  TId extends OfferConnectorId = OfferConnectorId,
> = SourceConnector<TId> & {
  readonly kind: "offer";
  parseWorkbook(
    bytes: Uint8Array,
    options?: ParseOfferWorkbookOptions,
  ): ParsedOfferWorkbook;
};
