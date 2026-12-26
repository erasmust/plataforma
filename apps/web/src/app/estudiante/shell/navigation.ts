/**
 * The sidebar, drawer and command palette share the same routes (M7-04).
 */
export type StudentNavKey =
  | "home"
  | "explorer"
  | "courses"
  | "deadlines"
  | "sources"
  | "engine"
  | "proposals"
  | "documents";
export type StudentNavItem = {
  key: StudentNavKey;
  href: string;
  /** Section this page belongs to; it is listed indented below it. */
  parent?: StudentNavKey;
  keywords?:
    | "explorerKeywords"
    | "coursesSectionKeywords"
    | "deadlinesKeywords"
    | "sourcesKeywords"
    | "engineKeywords";
};

export const STUDENT_DOCUMENTS_PATH = "/estudiante/documentos";
export const STUDENT_DEADLINES_PATH = "/estudiante/plazos";
export const STUDENT_HOME_PATH = "/estudiante";
export const STUDENT_CONTEXT_PATH = "/estudiante/contexto";
export const STUDENT_COURSES_PATH = "/estudiante/asignaturas";

export function studentNavigation(
  degreePath?: string | null,
): readonly StudentNavItem[] {
  return [
    { key: "home", href: STUDENT_HOME_PATH },
    {
      key: "explorer",
      href: "/estudiante/comparar",
      keywords: "explorerKeywords",
    },
    {
      key: "courses",
      href: STUDENT_COURSES_PATH,
      keywords: "coursesSectionKeywords",
    },
    {
      key: "engine",
      href: "/estudiante/analisis",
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
      href: degreePath ?? "/catalogo",
      keywords: "sourcesKeywords",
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
 * it, `true` while one of its child pages is open.
 */
export function sectionCurrent(
  pathname: string,
  section: StudentNavItem,
  navigation: readonly StudentNavItem[],
): "page" | "true" | undefined {
  if (isNavItemActive(pathname, section.href)) return "page";
  return navigation.some(
    (item) =>
      item.parent === section.key && isNavItemActive(pathname, item.href),
  )
    ? "true"
    : undefined;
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

/**
 * Pages already redesigned on the canvas use the full width (the home and,
 * from M6-09, one analysis in the Motor); the others keep a reading width.
 */
export function isWideStudentPage(pathname: string): boolean {
  const path = normalize(pathname);
  return (
    path === STUDENT_HOME_PATH ||
    path === STUDENT_DEADLINES_PATH ||
    path === STUDENT_DOCUMENTS_PATH ||
    path === STUDENT_CONTEXT_PATH ||
    path === STUDENT_COURSES_PATH ||
    path === "/estudiante/comparar" ||
    /^\/estudiante\/(analisis|propuestas)\/[^/]+$/.test(path)
  );
}
