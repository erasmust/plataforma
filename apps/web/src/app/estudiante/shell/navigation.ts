import {
  EXPLORER_PATH,
  FACE_PATH,
  MAP_PATH,
  SAVED_PATH,
} from "../comparar/_explorer/paths";

/**
 * The sidebar, drawer and command palette share the same routes (M7-04).
 */
export type StudentNavKey =
  | "home"
  | "explorer"
  | "table"
  | "map"
  | "saved"
  | "compare"
  | "courses"
  | "plan"
  | "choose"
  | "deadlines"
  | "sources"
  | "guides"
  | "rules"
  | "ownGuides"
  | "catalog"
  | "engine"
  | "proposals"
  | "documents";
export type StudentNavItem = {
  key: StudentNavKey;
  href: string;
  /** Section this page belongs to; it is listed indented below it. */
  parent?: StudentNavKey;
  /** The first page of its section, at the same address: only there. */
  first?: boolean;
  /** Every page it stands for, when `href` opens one of them. */
  root?: string;
  keywords?:
    | "explorerKeywords"
    | "mapKeywords"
    | "savedKeywords"
    | "compareKeywords"
    | "coursesSectionKeywords"
    | "deadlinesKeywords"
    | "sourcesKeywords"
    | "catalogKeywords"
    | "engineKeywords";
};

export const STUDENT_ENGINE_PATH = "/estudiante/analisis";
export const STUDENT_DOCUMENTS_PATH = "/estudiante/documentos";
export const STUDENT_DEADLINES_PATH = "/estudiante/plazos";
export const STUDENT_SOURCES_PATH = "/estudiante/fuentes";
export const STUDENT_CATALOG_PATH = "/catalogo";
export const ACCOUNT_SECURITY_PATH = "/cuenta/seguridad";
export const STUDENT_HOME_REQUEST = "ea-student-home-request";
export const STUDENT_HOME_PATH = "/estudiante";
export const STUDENT_CONTEXT_PATH = "/estudiante/contexto";
export const STUDENT_PLAN_PATH = "/estudiante/plan";
export const STUDENT_COURSES_PATH = "/estudiante/asignaturas";

export function studentNavigation(
  degreePath?: string | null,
): readonly StudentNavItem[] {
  return [
    { key: "home", href: STUDENT_HOME_PATH },
    {
      key: "explorer",
      href: EXPLORER_PATH,
      keywords: "explorerKeywords",
    },
    { key: "table", href: EXPLORER_PATH, parent: "explorer", first: true },
    {
      key: "map",
      href: MAP_PATH,
      parent: "explorer",
      keywords: "mapKeywords",
    },
    {
      key: "saved",
      href: SAVED_PATH,
      parent: "explorer",
      keywords: "savedKeywords",
    },
    {
      key: "compare",
      href: FACE_PATH,
      parent: "explorer",
      keywords: "compareKeywords",
    },
    {
      key: "courses",
      href: STUDENT_PLAN_PATH,
      keywords: "coursesSectionKeywords",
    },
    { key: "plan", href: STUDENT_PLAN_PATH, parent: "courses", first: true },
    { key: "choose", href: STUDENT_COURSES_PATH, parent: "courses" },
    {
      key: "engine",
      href: STUDENT_ENGINE_PATH,
      parent: "courses",
      keywords: "engineKeywords",
    },
    { key: "proposals", href: "/estudiante/propuestas", parent: "courses" },
    { key: "documents", href: STUDENT_DOCUMENTS_PATH, parent: "courses" },
    {
      key: "deadlines",
      href: STUDENT_DEADLINES_PATH,
      keywords: "deadlinesKeywords",
    },
    {
      key: "sources",
      href: STUDENT_SOURCES_PATH,
      keywords: "sourcesKeywords",
    },
    {
      key: "guides",
      href: STUDENT_SOURCES_PATH,
      parent: "sources",
      first: true,
    },
    { key: "rules", href: `${STUDENT_SOURCES_PATH}/normas`, parent: "sources" },
    {
      key: "ownGuides",
      href: `${STUDENT_SOURCES_PATH}/tuyas`,
      parent: "sources",
    },
    {
      key: "catalog",
      href: degreePath ?? STUDENT_CATALOG_PATH,
      root: STUDENT_CATALOG_PATH,
      parent: "sources",
      keywords: "catalogKeywords",
    },
  ];
}

/** Sections of the phone bar; the rest stay one tap away in the menu. */
export const STUDENT_BAR_KEYS = [
  "home",
  "explorer",
  "courses",
  "deadlines",
] as const satisfies readonly StudentNavKey[];

/**
 * What a section announces on this path: `page` on its own page or one below
 * it, `true` elsewhere in the section or while one of its child pages is open.
 */
export function sectionCurrent(
  pathname: string,
  section: StudentNavItem,
  navigation: readonly StudentNavItem[],
): "page" | "true" | undefined {
  if (openPage(pathname, section, navigation)) return "true";
  return isNavItemActive(pathname, section.href) ? "page" : undefined;
}

/** The page of a section that is open, among the ones listed below it. */
export function openPage(
  pathname: string,
  section: StudentNavItem,
  navigation: readonly StudentNavItem[],
): StudentNavItem | undefined {
  return navigation.find(
    (item) =>
      item.parent === section.key &&
      (item.first
        ? normalize(pathname) === item.href
        : isNavItemActive(pathname, item.root ?? item.href)),
  );
}

function normalize(pathname: string): string {
  return pathname.length > 1 ? pathname.replace(/\/+$/, "") : pathname;
}

/** Home is active only on its own path; other items also on their subpages. */
export function isNavItemActive(pathname: string, href: string): boolean {
  const path = normalize(pathname);
  if (href === STUDENT_HOME_PATH) return path === STUDENT_HOME_PATH;
  return path === href || path.startsWith(`${href}/`);
}

/** Pages that reach every edge and set their own margins. */
export function isEdgeToEdgePage(pathname: string): boolean {
  const path = normalize(pathname);
  return (
    path === STUDENT_HOME_PATH ||
    isNavItemActive(path, EXPLORER_PATH) ||
    isNavItemActive(path, STUDENT_ENGINE_PATH) ||
    path === STUDENT_PLAN_PATH ||
    path === STUDENT_DEADLINES_PATH ||
    isNavItemActive(path, STUDENT_SOURCES_PATH) ||
    /^\/estudiante\/propuestas\/[^/]+$/.test(path)
  );
}

/**
 * Pages laid out in columns use the full width; lists and texts keep a reading
 * width on the same left edge.
 */
export function isWideStudentPage(pathname: string): boolean {
  const path = normalize(pathname);
  return (
    path === STUDENT_HOME_PATH ||
    path === STUDENT_DEADLINES_PATH ||
    path === STUDENT_DOCUMENTS_PATH ||
    path === STUDENT_CONTEXT_PATH ||
    path === ACCOUNT_SECURITY_PATH ||
    path === STUDENT_COURSES_PATH ||
    path === STUDENT_PLAN_PATH ||
    isNavItemActive(path, EXPLORER_PATH) ||
    /^\/estudiante\/(analisis|propuestas)\/[^/]+$/.test(path)
  );
}
