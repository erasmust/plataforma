import { type HTMLElement, parse } from "node-html-parser";
import { decodeHtmlBytes } from "../extraction/html-parser.ts";
import {
  isRetryableStatus,
  type PoliteHttpRequestInput,
  politeHttpRequest,
} from "../http-polite.ts";
import { HostRateLimiter } from "../rate-limiter.ts";
import { RobotsCache } from "../robots.ts";
import {
  buildUamListingUrl,
  parseUamListingHtml,
  toSigmaAcademicYear,
  UAM_CONNECTOR_ID,
  UAM_DEFAULT_BASE_URL,
  UAM_MIN_INTERVAL_SECONDS,
} from "./uam.ts";
import { collectUamAdmissions } from "./uam-admissions.ts";

const DIRECTORY_URL = "https://www.uam.es/uam/todos-grados";
const FACULTY_GUIDE_INDEXES = [
  "https://www.uam.es/educacion/estudios/grado/guias-docentes",
  "https://www.uam.es/eps/estudios/guias-docentes",
  "https://www.uam.es/medicina/estudios/guias-docentes",
] as const;
const sigmaBase = new URL(UAM_DEFAULT_BASE_URL);
const allowedHosts = [new URL(DIRECTORY_URL).hostname, sigmaBase.hostname];
const programLabel =
  /(?:Doble Grado en |Grado en |Programa Internacional de (?:Doble|Múltiple) Titulación |Programa Académico de ).+?(?=Idioma:|Duración:|$)/i;
const permittedCode = /^\d{1,8}$/;
const courseCode = /^[a-z0-9_-]{3,20}$/i;

type Evidence = { url: string; quote: string };
type Program = Evidence & {
  directory: Evidence;
  type: "degree" | "double" | "international" | "integrated";
  affiliated: boolean;
};
type Link = Evidence & { centerCode: string; planCode: string };
type SkippedListing = {
  reason: "excluded_interface_language";
  evidence: {
    entradaPublica: "true";
    idiomaPais: string;
    _anoAcademico: string;
    _centro: string;
    _planEstudio: string;
  };
};
type Card = {
  plans: Link[];
  // Absent for older v1 cards and failed reads. The card key identifies the source.
  skippedListings?: SkippedListing[];
  academicLinks: Evidence[];
  officialTitle: string | null;
  failure?: string;
};
type Guide = Pick<
  ReturnType<typeof parseUamListingHtml>["guides"][number],
  | "code"
  | "title"
  | "guideUrl"
  | "courseYear"
  | "credits"
  | "period"
  | "language"
>;
type Plan = {
  connectorId: typeof UAM_CONNECTOR_ID;
  academicYear: string;
  centerCode: string;
  planCode: string;
  listingUrl: string;
  expectedCount: number | null;
  evidence: Evidence;
  guides: Guide[];
  incidents: { code: string | null; reason: string; evidence: Evidence }[];
};
export type UamInventory = {
  version: 1;
  academicYear: string;
  programs: Program[];
  cards: Record<string, Card>;
  supplemental: Record<string, Card>;
  plans: Plan[];
  admissions?: Awaited<ReturnType<typeof collectUamAdmissions>>;
};

function isTransientFailure(reason: string | undefined): boolean {
  if (!reason) return false;
  if (reason === "NETWORK_ERROR" || reason === "ROBOTS_UNAVAILABLE")
    return true;
  const status = /^HTTP_(\d{3})$/.exec(reason);
  return status !== null && isRetryableStatus(Number(status[1]));
}

const unverifiedTotal = "listing_denominator_unverified";
const guideIncidents = new Set([
  "duplicate_listing_code",
  "no_canonical_guide",
  "scope_mismatch",
]);
// Non-HTTP failures emitted by politeHttpRequest in legacy v1 inventories.
const legacyRequestFailures = new Set([
  "BLOCKED_HOST",
  "OUT_OF_SCOPE",
  "UNSAFE_TARGET",
  "INVALID_TARGET",
  "ROBOTS_UNAVAILABLE",
  "ROBOTS_DISALLOWED",
  "UNSAFE_REDIRECT",
  "REDIRECT_MISSING_LOCATION",
  "TOO_MANY_REDIRECTS",
  "INVALID_REDIRECT_URL",
  "NETWORK_ERROR",
  "RESPONSE_TOO_LARGE",
  "BODY_READ_ERROR",
  "TDM_RESERVED",
]);

// The v1 inventory never recorded proof of zero. A plan incident must not
// contribute a course code to the coverage report.
export function normalizeUamListingTotal(plan: {
  connectorId: string;
  planCode: string;
  expectedCount: number | null;
  evidence: Evidence;
  guides: readonly { code: string }[];
  incidents: {
    code: string | null;
    reason: string;
    evidence?: Evidence | null;
  }[];
}) {
  if (plan.connectorId !== UAM_CONNECTOR_ID) return;
  if (plan.expectedCount !== null && plan.expectedCount > 0) {
    // A guide link can identify a course even if the visible cell is empty.
    // Its code disproves a smaller count, but cannot prove a new total.
    const codes = new Set(plan.guides.map(({ code }) => code));
    for (const { code, reason } of plan.incidents) {
      if (code && guideIncidents.has(reason) && courseCode.test(code))
        codes.add(code);
    }
    if (codes.size <= plan.expectedCount) return;
    plan.expectedCount = null;
  }
  // The old request failure branch saved only the plan reference and its
  // evidence. A matching code alone may also identify a real course.
  const failure = plan.incidents[0];
  if (
    plan.expectedCount === null &&
    plan.guides.length === 0 &&
    plan.incidents.length === 1 &&
    failure?.code === plan.planCode &&
    failure.evidence?.url === plan.evidence.url &&
    failure.evidence.quote === plan.evidence.quote &&
    (/^HTTP_\d{3}$/.test(failure.reason) ||
      legacyRequestFailures.has(failure.reason))
  ) {
    failure.code = null;
  }
  const incident = plan.incidents.find(
    ({ reason }) => reason === unverifiedTotal,
  );
  if (incident) incident.code = null;
  else if (
    plan.expectedCount === 0 ||
    plan.incidents.every(({ reason }) => guideIncidents.has(reason))
  ) {
    plan.incidents.push({
      code: null,
      reason: unverifiedTotal,
      evidence: plan.evidence,
    });
  }
  plan.expectedCount = null;
}

function shouldRetryListing(plan: Plan): boolean {
  // A permanent refusal takes precedence even if an earlier read was incomplete.
  return (
    plan.expectedCount === null &&
    plan.incidents.every(
      ({ reason }) =>
        reason === unverifiedTotal ||
        guideIncidents.has(reason) ||
        isTransientFailure(reason),
    )
  );
}

// A new total must account for prior valid codes and canonical guides.
// Never infer a total from the union of two incomplete responses.
function reconcileListing(previous: Plan, current: Plan) {
  const guides = new Set(current.guides.map(({ code }) => code));
  const missingGuides = previous.guides.filter(({ code }) => !guides.has(code));
  const issues = new Set(current.incidents.map(({ code }) => code));
  const missingIssues = previous.incidents.filter(
    ({ code, reason }) =>
      code !== null &&
      guideIncidents.has(reason) &&
      !guides.has(code) &&
      !issues.has(code),
  );
  if (
    current.expectedCount !== null &&
    !missingGuides.length &&
    !missingIssues.some(({ code }) => code !== null && courseCode.test(code))
  )
    return;
  current.guides.push(...missingGuides);
  current.incidents.unshift(...missingIssues);
  current.expectedCount = null;
  normalizeUamListingTotal(current);
}

function squeeze(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

function academicText(text: string): string {
  const cleaned = squeeze(text);
  return cleaned.length <= 280 &&
    !/@|paginas-blancas|tel[eé]fono/i.test(cleaned)
    ? cleaned
    : "";
}

function httpsUrl(value: string, origin: string): URL | null {
  try {
    const url = new URL(value, origin);
    if (url.protocol !== "https:" || url.port || url.username || url.password)
      return null;
    return url;
  } catch {
    return null;
  }
}

function relatedLinks(root: HTMLElement, origin: string): Evidence[] {
  return root.querySelectorAll("a[href], iframe[src]").flatMap((element) => {
    const value = element.getAttribute("href") ?? element.getAttribute("src");
    const quote = academicText(
      element.text || element.getAttribute("title") || "",
    );
    const url = value && httpsUrl(value, origin);
    return url && quote ? [{ url: url.href, quote }] : [];
  });
}

export function parseUamDirectoryHtml(
  html: string,
  url = DIRECTORY_URL,
): Program[] {
  const programs = new Map<string, Program>();
  const root = parse(html);
  for (const link of relatedLinks(root.querySelector("main") ?? root, url)) {
    const quote = programLabel.exec(link.quote)?.[0]?.trim();
    if (
      !quote ||
      !/^(?:Ciencias|Artes|Ingenier[ií]a|Doble Grado en |Grado en |Programa )/i.test(
        link.quote,
      )
    )
      continue;
    const type = /^Doble Grado/i.test(quote)
      ? "double"
      : /^Grado/i.test(quote)
        ? "degree"
        : /^Programa Internacional/i.test(quote)
          ? "international"
          : "integrated";
    programs.set(link.url + quote, {
      ...link,
      quote,
      type,
      directory: { url, quote },
      affiliated: /centro adscrito/i.test(quote),
    });
  }
  return [...programs.values()];
}

export function parseUamPlanLinksHtml(html: string, url: string): Card {
  const root = parse(html);
  const plans = new Map<string, Link>();
  const skippedListings = new Map<string, SkippedListing>();
  const academicLinks: Evidence[] = [];
  for (const link of relatedLinks(root.querySelector("main") ?? root, url)) {
    const dest = new URL(link.url);
    const isSigma = dest.origin === sigmaBase.origin;
    if (
      !isSigma &&
      /gu[ií]as docentes|plan(?:es)? de estudio|horarios|centro adscrito/i.test(
        link.quote,
      )
    ) {
      academicLinks.push(link);
      continue;
    }
    if (
      !isSigma ||
      /(?:m[aá]ster|doctorado|postgrado|posgrado)/i.test(link.quote) ||
      !/^\/doa\/consultaPublica\/look(?:\[conpub\]|%5bconpub%5d)BuscarPubGuiaDocAs$/i.test(
        dest.pathname,
      ) ||
      dest.searchParams.get("entradaPublica") !== "true"
    )
      continue;
    const centerCode = dest.searchParams.get("_centro") ?? "";
    const planCode = dest.searchParams.get("_planEstudio") ?? "";
    if (!permittedCode.test(centerCode) || !permittedCode.test(planCode))
      continue;
    const language = dest.searchParams.get("idiomaPais") ?? "";
    if (language === "es.ES") {
      plans.set(`${centerCode}/${planCode}`, { ...link, centerCode, planCode });
      continue;
    }

    // Keep only unambiguous public values, never the URL or the link label.
    const year = dest.searchParams.get("_anoAcademico") ?? "";
    if (!/^[a-z]{2}\.[A-Z]{2}$/.test(language) || !/^\d{4}$/.test(year))
      continue;
    const evidence: SkippedListing["evidence"] = {
      entradaPublica: "true",
      idiomaPais: language,
      _anoAcademico: year,
      _centro: centerCode,
      _planEstudio: planCode,
    };
    if (
      Object.keys(evidence).some(
        (key) => dest.searchParams.getAll(key).length !== 1,
      )
    )
      continue;
    skippedListings.set(`${centerCode}/${planCode}/${year}/${language}`, {
      reason: "excluded_interface_language",
      evidence,
    });
  }
  return {
    plans: [...plans.values()],
    skippedListings: [...skippedListings.values()],
    academicLinks,
    officialTitle:
      academicText(root.querySelector("main h1")?.text ?? "") || null,
  };
}

function listedCodes(html: string): Map<string, number> | null {
  const root = parse(html);
  for (const table of root.querySelectorAll("table")) {
    if (table.parentNode?.closest("table")) continue;
    const rows = table
      .querySelectorAll("tr")
      .filter((row) => row.closest("table") === table);
    const header = rows
      .map((row) =>
        row.querySelectorAll("th").filter((cell) => cell.closest("tr") === row),
      )
      .find((cells) => cells.length > 0);
    const column =
      header?.findIndex((cell) =>
        /c[oó]digo|^cod\.?$/i.test(squeeze(cell.text)),
      ) ?? -1;
    if (column < 0) continue;
    const counts = new Map<string, number>();
    for (const row of rows) {
      const cells = row
        .querySelectorAll("td")
        .filter((cell) => cell.closest("tr") === row);
      const raw = squeeze(cells[column]?.text ?? "");
      if (courseCode.test(raw)) counts.set(raw, (counts.get(raw) ?? 0) + 1);
    }
    return counts.size > 0 ? counts : null;
  }
  return null;
}

export function parseUamPlanListing(
  html: string,
  input: Omit<Plan, "expectedCount" | "guides" | "incidents" | "connectorId">,
): Plan {
  const rows = listedCodes(html);
  const { guides: parsed } = parseUamListingHtml(html, {
    academicYear: input.academicYear,
    planCode: input.planCode,
  });
  const plan: Plan = {
    ...input,
    connectorId: UAM_CONNECTOR_ID,
    expectedCount: rows?.size ?? null,
    guides: [],
    incidents: [],
  };
  const incident = (code: string, reason: string) => {
    plan.incidents.push({
      code,
      reason,
      evidence: { url: input.listingUrl, quote: code },
    });
  };
  for (const guide of parsed) {
    const form = guide.formFields;
    if ((rows?.get(guide.code) ?? 0) > 1) {
      incident(guide.code, "duplicate_listing_code");
    } else if (!form._centroDesc || !form._estudioDesc || !form._numGrupos) {
      incident(guide.code, "no_canonical_guide");
    } else if (
      form._centroDesc !== input.centerCode ||
      form._codigoPlan !== input.planCode ||
      form._anoAcademico !== toSigmaAcademicYear(input.academicYear) ||
      form._codAsignatura !== guide.code ||
      form.idiomaPais !== "es.ES" ||
      form.entradaPublica !== "true"
    ) {
      incident(guide.code, "scope_mismatch");
    } else {
      const { code, title, guideUrl, courseYear, credits, period, language } =
        guide;
      plan.guides.push({
        code,
        title,
        guideUrl,
        courseYear,
        credits,
        period,
        language,
      });
    }
  }
  const parsedCodes = new Set(parsed.map((guide) => guide.code));
  for (const code of rows?.keys() ?? []) {
    if (!parsedCodes.has(code)) incident(code, "no_canonical_guide");
  }
  normalizeUamListingTotal(plan);
  return plan;
}

export async function collectUamInventory(input: {
  academicYear: string;
  existing?: UamInventory;
  catalogOnly?: boolean;
  admissionsUrl?: string;
  request?: typeof politeHttpRequest;
  persist: (state: UamInventory) => void;
}): Promise<UamInventory> {
  const state: UamInventory = input.existing ?? {
    version: 1,
    academicYear: input.academicYear,
    programs: [],
    cards: {},
    supplemental: {},
    plans: [],
  };
  if (
    state.version !== 1 ||
    state.academicYear !== input.academicYear ||
    state.plans.some((plan) => plan.academicYear !== state.academicYear)
  )
    throw new Error("Inventory checkpoint is for another academic year");
  for (const plan of state.plans) normalizeUamListingTotal(plan);
  const rateLimiter = new HostRateLimiter();
  const robotsCache = new RobotsCache();
  if (
    input.admissionsUrl &&
    state.admissions?.evidence.url !== input.admissionsUrl
  ) {
    state.admissions = await collectUamAdmissions(
      input.admissionsUrl,
      state.academicYear,
      {
        rateLimiter,
        robotsCache,
      },
    );
    input.persist(state);
  }
  const request = input.request ?? politeHttpRequest;
  const fetchDocument = async (
    url: string,
    encoding: "utf-8" | "iso-8859-1",
  ): Promise<{ html: string; url: string } | { failure: string }> => {
    const fetchFn: typeof fetch = (resource, options) => {
      const target = new URL(
        resource instanceof Request ? resource.url : resource,
      );
      if (
        target.protocol !== "https:" ||
        !allowedHosts.includes(target.hostname)
      ) {
        return Promise.reject(
          new Error("UAM inventory redirected to another source"),
        );
      }
      return fetch(resource, options);
    };
    const options: PoliteHttpRequestInput = {
      url,
      rateLimiter,
      robotsCache,
      fetchFn,
      minIntervalSeconds: UAM_MIN_INTERVAL_SECONDS,
    };
    const response = await request(options);
    return response.outcome === "ok"
      ? {
          html: decodeHtmlBytes(response.bytes, response.contentType, encoding),
          url: response.finalUrl,
        }
      : { failure: response.errorCode };
  };
  if (state.programs.length === 0) {
    const directory = await fetchDocument(DIRECTORY_URL, "utf-8");
    if ("failure" in directory)
      throw new Error("Cannot read the UAM directory");
    state.programs = parseUamDirectoryHtml(directory.html, directory.url);
    if (state.programs.length === 0)
      throw new Error("UAM directory has no recognizable programs");
    input.persist(state);
  }
  const readCard = async (url: string): Promise<Card> => {
    const document = await fetchDocument(url, "utf-8");
    return "failure" in document
      ? {
          plans: [],
          academicLinks: [],
          officialTitle: null,
          failure: document.failure,
        }
      : parseUamPlanLinksHtml(document.html, document.url);
  };
  const sites = new Set<string>(FACULTY_GUIDE_INDEXES);
  for (const program of state.programs) {
    if (!allowedHosts.includes(new URL(program.url).hostname)) continue;
    if (
      !state.cards[program.url] ||
      isTransientFailure(state.cards[program.url]?.failure)
    ) {
      state.cards[program.url] = await readCard(program.url);
      input.persist(state);
    }
    for (const link of state.cards[program.url]?.academicLinks ?? []) {
      if (
        new URL(link.url).hostname === allowedHosts[0] &&
        /gu[ií]as docentes/i.test(link.quote)
      ) {
        sites.add(link.url);
      }
    }
  }
  for (const url of sites) {
    if (
      state.supplemental[url] &&
      !isTransientFailure(state.supplemental[url]?.failure)
    )
      continue;
    state.supplemental[url] = await readCard(url);
    input.persist(state);
  }
  if (input.catalogOnly) return state;
  const targets = new Map<string, Link & { evidence: Evidence }>();
  for (const program of state.programs) {
    for (const link of state.cards[program.url]?.plans ?? []) {
      targets.set(`${link.centerCode}/${link.planCode}`, {
        ...link,
        evidence: { url: program.url, quote: program.quote },
      });
    }
  }
  for (const [url, page] of Object.entries(state.supplemental)) {
    for (const link of page.plans) {
      const key = `${link.centerCode}/${link.planCode}`;
      if (!targets.has(key))
        targets.set(key, { ...link, evidence: { url, quote: link.quote } });
    }
  }
  const previousPlans = new Map(
    state.plans.map((plan, index) => [
      `${plan.centerCode}/${plan.planCode}`,
      index,
    ]),
  );
  for (const [key, link] of targets) {
    const index = previousPlans.get(key);
    const previous = index === undefined ? undefined : state.plans[index];
    if (previous && !shouldRetryListing(previous)) continue;
    const listingUrl = buildUamListingUrl({
      academicYear: state.academicYear,
      centreCode: link.centerCode,
      planCode: link.planCode,
    });
    const doc = await fetchDocument(listingUrl, "iso-8859-1");
    const scope = {
      academicYear: state.academicYear,
      centerCode: link.centerCode,
      planCode: link.planCode,
      listingUrl,
      evidence: link.evidence,
    };
    const plan: Plan =
      "failure" in doc
        ? {
            ...scope,
            connectorId: UAM_CONNECTOR_ID,
            expectedCount: null,
            guides: previous?.guides ?? [],
            incidents: [
              ...(previous?.incidents ?? []).filter(
                ({ reason }) => !isTransientFailure(reason),
              ),
              {
                code: null,
                reason: doc.failure,
                evidence: link.evidence,
              },
            ],
          }
        : parseUamPlanListing(doc.html, scope);
    if (previous && !("failure" in doc)) reconcileListing(previous, plan);
    if (index === undefined) state.plans.push(plan);
    else state.plans[index] = plan;
    input.persist(state);
  }
  return state;
}
